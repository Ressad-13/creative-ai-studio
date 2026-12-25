import { ApiError, isApiError } from "@/services/api/client";
import type { Job, Media, UploadTarget } from "@/types/media";
import type { ChunkTransport } from "./chunk-transport";
import { contentRange, nextChunk } from "./chunking";
import { contentTypeFor } from "./content-types";
import {
  describeJobError,
  describeMediaError,
  errorCode,
  isAbortError,
  isTransientError,
  type MediaErrorInfo,
} from "./errors";
import { DEFAULT_MAX_POLL_MS, DEFAULT_POLL_INTERVALS_MS, pollJob } from "./job-polling";
import type { MediaApi } from "./media-api";
import { sha256OfBlob } from "./sha256";
import { delayFor, sleep as defaultSleep, throwIfAborted, type Sleep } from "./timing";

/**
 * Resumable upload of one file (MED-016, MED-017):
 *
 * 1. SHA-256 in the browser (sha256.ts);
 * 2. POST /api/v1/media -> media + signed upload target (chunk_size);
 * 3. PUT chunks with Content-Range to the signed URL, from the server's
 *    received_bytes. On a network error, timeout, 5xx or 429 the upload waits
 *    (backoff), asks GET upload-status for the bytes really received (and a
 *    fresh signed URL) and resumes there. offset_mismatch and
 *    invalid_signature (expired URL) resynchronize the same way at once;
 * 4. POST complete -> job id (upload_incomplete resumes the upload);
 * 5. polls GET /api/v1/jobs/{id} until the thumbnail job ends, then reloads
 *    the media.
 *
 * Pause aborts the chunk in flight (the server keeps what it received);
 * resume resynchronizes first. Cancel aborts and deletes the media.
 *
 * After a page reload (resume.ts), an upload is rebuilt with `resumeFrom`:
 * the pending media and the checksum of the file the user picked again
 * (already checked against the media). Steps 1 and 2 are skipped; the run
 * starts with GET upload-status (received_bytes, fresh signed URL).
 */
export type UploadPhase =
  | "queued"
  | "hashing"
  | "creating"
  | "uploading"
  | "paused"
  | "retrying"
  | "completing"
  | "processing"
  | "done"
  | "failed"
  | "cancelled";

/** Phases during which the upload uses the network slot of the queue. */
export const ACTIVE_PHASES: readonly UploadPhase[] = ["hashing", "creating", "uploading", "retrying", "completing"];
export const FINISHED_PHASES: readonly UploadPhase[] = ["done", "failed", "cancelled"];

export interface UploadSnapshot {
  phase: UploadPhase;
  filename: string;
  size: number;
  contentType: string;
  hashedBytes: number;
  /** Bytes confirmed by the server plus the progress of the chunk in flight. */
  sentBytes: number;
  media: Media | null;
  job: Job | null;
  error: MediaErrorInfo | null;
  /** Consecutive automatic retries of the current failure streak. */
  retryAttempt: number;
  /** True when processing was still running when the client stopped waiting. */
  processingTimedOut: boolean;
}

export interface UploadOptions {
  api: MediaApi;
  transport: ChunkTransport;
  projectId?: string | null;
  hash?: (file: Blob, options: { signal: AbortSignal; onProgress: (bytes: number) => void }) => Promise<string>;
  sleep?: Sleep;
  now?: () => number;
  /** Backoff between automatic retries; the last value repeats. */
  retryDelaysMs?: readonly number[];
  /** Consecutive automatic retries before the upload stops as failed (it can still be retried). */
  maxRetries?: number;
  /** Refresh the signed URL when it expires within this margin. */
  urlRenewMarginMs?: number;
  pollIntervalsMs?: readonly number[];
  maxPollMs?: number;
  /** Continues an upload declared earlier (another page load): its pending media and the file's checked SHA-256. */
  resumeFrom?: { media: Media; checksum: string } | null;
}

export const DEFAULT_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000] as const;
const MAX_RESYNCS_WITHOUT_PROGRESS = 3;

export interface UploadFile extends Blob {
  readonly name: string;
}

export class MediaUpload {
  readonly file: UploadFile;
  private readonly options: Required<Omit<UploadOptions, "projectId" | "resumeFrom">> & { projectId: string | null };
  private snapshot: UploadSnapshot;
  private readonly listeners = new Set<() => void>();
  private controller: AbortController | null = null;
  private running: Promise<void> | null = null;
  private checksum: string | null = null;
  private target: UploadTarget | null = null;
  private targetRenewable = false;
  private received = 0;
  private jobId: string | null = null;

  constructor(file: UploadFile, options: UploadOptions) {
    this.file = file;
    this.options = {
      hash: (blob, { signal, onProgress }) => sha256OfBlob(blob, { signal, onProgress }),
      sleep: defaultSleep,
      now: Date.now,
      retryDelaysMs: DEFAULT_RETRY_DELAYS_MS,
      maxRetries: 6,
      urlRenewMarginMs: 30_000,
      pollIntervalsMs: DEFAULT_POLL_INTERVALS_MS,
      maxPollMs: DEFAULT_MAX_POLL_MS,
      ...options,
      projectId: options.projectId ?? options.resumeFrom?.media.project_id ?? null,
    };
    const resumeFrom = options.resumeFrom ?? null;
    if (resumeFrom) {
      this.checksum = resumeFrom.checksum;
      this.received = resumeFrom.media.received_bytes;
    }
    this.snapshot = {
      phase: "queued",
      filename: file.name,
      size: file.size,
      contentType: resumeFrom?.media.content_type ?? contentTypeFor(file),
      hashedBytes: resumeFrom ? file.size : 0,
      sentBytes: resumeFrom?.media.received_bytes ?? 0,
      media: resumeFrom?.media ?? null,
      job: null,
      error: null,
      retryAttempt: 0,
      processingTimedOut: false,
    };
  }

  // ---- Observable state -------------------------------------------------------

  getSnapshot = (): UploadSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(patch: Partial<UploadSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  // ---- Controls ---------------------------------------------------------------

  get canPause(): boolean {
    return this.snapshot.phase === "uploading" || this.snapshot.phase === "retrying";
  }

  get canResume(): boolean {
    return this.snapshot.phase === "paused" || (this.snapshot.phase === "failed" && !!this.snapshot.error?.retryable);
  }

  get canCancel(): boolean {
    return !FINISHED_PHASES.includes(this.snapshot.phase) && this.snapshot.phase !== "processing";
  }

  /** True while a run is in progress (including while it waits for processing). */
  get isRunning(): boolean {
    return this.running !== null;
  }

  /** Starts (or resumes, or retries) the upload; resolves when it stops for any reason. */
  start(): Promise<void> {
    if (this.running) {
      // A paused or stopped run is still unwinding: start again once it has.
      if (this.controller?.signal.aborted) return this.running.then(() => this.start());
      return this.running;
    }
    const { phase } = this.snapshot;
    if (phase !== "queued" && !this.canResume) return Promise.resolve();
    const controller = new AbortController();
    this.controller = controller;
    // Set before any state change, so listeners reacting to it never start a second run.
    const running = Promise.resolve()
      .then(() => {
        this.update({ error: null, retryAttempt: 0 });
        return this.run(controller.signal);
      })
      .finally(() => {
        if (this.controller === controller) this.controller = null;
        if (this.running === running) {
          this.running = null;
          this.update({}); // Lets a queue start the next upload (or this one again after a quick resume).
        }
      });
    this.running = running;
    return running;
  }

  /** Waits in the queue again (after a pause or a retryable failure). */
  requeue(): void {
    if (this.canResume) this.update({ phase: "queued", error: null });
  }

  pause(): void {
    if (!this.canPause) return;
    this.controller?.abort();
    this.update({ phase: "paused", sentBytes: this.received, retryAttempt: 0 });
  }

  /** Aborts whatever runs (page left) without deleting anything on the server. */
  stop(): void {
    this.controller?.abort();
  }

  /** Aborts and deletes the media on the server (its partial file included). */
  async cancel(): Promise<void> {
    if (!this.canCancel) return;
    this.controller?.abort();
    this.update({ phase: "cancelled", error: null });
    const media = this.snapshot.media;
    if (media) {
      try {
        await this.options.api.remove(media.id);
      } catch {
        // Best effort: an abandoned pending upload is harmless and can be deleted from the library.
      }
    }
  }

  // ---- Run --------------------------------------------------------------------

  private async run(signal: AbortSignal): Promise<void> {
    try {
      if (!this.checksum) {
        this.update({ phase: "hashing", hashedBytes: 0 });
        this.checksum = await this.options.hash(this.file, {
          signal,
          onProgress: (bytes) => !signal.aborted && this.update({ hashedBytes: bytes }),
        });
        throwIfAborted(signal);
        this.update({ hashedBytes: this.file.size });
      }

      if (!this.snapshot.media) {
        this.update({ phase: "creating" });
        const created = await this.options.api.create(
          {
            filename: this.file.name,
            content_type: this.snapshot.contentType,
            size_bytes: this.file.size,
            checksum_sha256: this.checksum,
            project_id: this.options.projectId,
          },
          signal,
        );
        throwIfAborted(signal);
        this.setTarget(created.upload);
        this.received = created.media.received_bytes;
        this.update({ media: created.media, sentBytes: this.received });
      } else if (this.snapshot.media.status === "pending_upload") {
        // Resume or retry: the server's received size is the truth.
        await this.withRetries(signal, () => this.resync(signal));
      }

      if (!this.jobId && this.snapshot.media?.status === "pending_upload") {
        await this.uploadAndComplete(signal);
      }
      await this.waitForProcessing(signal);
    } catch (error) {
      if (signal.aborted || isAbortError(error)) return; // Paused or cancelled: the phase is already set.
      this.update({ phase: "failed", error: describeMediaError(error), sentBytes: this.received });
    }
  }

  /** GET upload-status: bytes received, fresh signed URL; reloads the media when it is no longer pending. */
  private async resync(signal: AbortSignal): Promise<void> {
    const media = this.snapshot.media!;
    const status = await this.options.api.uploadStatus(media.id, signal);
    throwIfAborted(signal);
    this.received = status.received_bytes;
    if (status.upload) {
      this.setTarget(status.upload);
      this.update({ sentBytes: this.received, media: { ...media, received_bytes: this.received } });
      return;
    }
    const current = await this.options.api.get(media.id, signal);
    throwIfAborted(signal);
    this.update({ media: current, sentBytes: this.received });
  }

  /** Runs `step`, retrying transient failures with backoff (phase "retrying" meanwhile). */
  private async withRetries<T>(signal: AbortSignal, step: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await step();
        if (this.snapshot.retryAttempt) this.update({ retryAttempt: 0 });
        return result;
      } catch (error) {
        if (signal.aborted || !isTransientError(error) || attempt >= this.options.maxRetries) throw error;
        await this.backoff(signal, attempt, error);
      }
    }
  }

  private async backoff(signal: AbortSignal, attempt: number, error: unknown): Promise<void> {
    const previous = this.snapshot.phase;
    this.update({ phase: "retrying", retryAttempt: attempt + 1, error: describeMediaError(error), sentBytes: this.received });
    const retryAfterMs = isApiError(error) && error.retryAfter ? error.retryAfter * 1000 : 0;
    await this.options.sleep(Math.max(delayFor(this.options.retryDelaysMs, attempt), retryAfterMs), signal);
    this.update({ phase: previous === "retrying" ? "uploading" : previous, error: null });
  }

  private setTarget(target: UploadTarget) {
    this.target = target;
    // Proactive renewal only for a URL that, by the local clock, has time left
    // when received: with a skewed clock (or a very short TTL) renewing would
    // loop; such a URL is used until the server refuses it (invalid_signature).
    const expires = Date.parse(target.expires_at);
    this.targetRenewable = Number.isFinite(expires) && expires - this.options.now() > this.options.urlRenewMarginMs;
  }

  private urlExpiresSoon(): boolean {
    if (!this.target) return true;
    if (!this.targetRenewable) return false;
    const expires = Date.parse(this.target.expires_at);
    return expires - this.options.now() < this.options.urlRenewMarginMs;
  }

  private async uploadAndComplete(signal: AbortSignal): Promise<void> {
    for (let completions = 0; ; completions++) {
      await this.uploadChunks(signal);
      if (this.snapshot.media?.status !== "pending_upload") return; // Closed meanwhile (see resync).
      this.update({ phase: "completing" });
      try {
        await this.withRetries(signal, () => this.complete(signal));
        return;
      } catch (error) {
        if (signal.aborted) throw error;
        if (errorCode(error) === "upload_incomplete" && completions < 2) {
          await this.withRetries(signal, () => this.resync(signal));
          continue;
        }
        throw error;
      }
    }
  }

  private async complete(signal: AbortSignal): Promise<void> {
    const media = this.snapshot.media!;
    try {
      const completed = await this.options.api.complete(media.id, signal);
      throwIfAborted(signal);
      this.jobId = completed.job_id;
      this.update({ media: completed.media });
    } catch (error) {
      if (signal.aborted) throw error;
      const lostAnswer = isTransientError(error);
      if (errorCode(error) !== "upload_closed" && !lostAnswer) throw error;
      // The media may have been completed by a request whose answer was lost.
      const current = await this.options.api.get(media.id, signal);
      throwIfAborted(signal);
      this.update({ media: current });
      if (current.status === "processing" || current.status === "ready") return;
      throw error;
    }
  }

  private async uploadChunks(signal: AbortSignal): Promise<void> {
    const size = this.file.size;
    let resyncsWithoutProgress = 0;
    this.update({ phase: "uploading" });
    for (let failures = 0; ; ) {
      if (this.snapshot.media?.status !== "pending_upload") return;
      const chunkSize = this.target?.chunk_size ?? 8 * 1024 * 1024;
      const chunk = nextChunk(this.received, size, chunkSize);
      if (!chunk) return;
      if (this.urlExpiresSoon()) {
        await this.withRetries(signal, () => this.resync(signal));
        continue;
      }
      try {
        const progress = await this.options.transport({
          url: this.target!.url,
          body: this.file.slice(chunk.start, chunk.end),
          contentRange: contentRange(chunk, size),
          signal,
          onProgress: (loaded) => !signal.aborted && this.update({ sentBytes: chunk.start + loaded }),
        });
        throwIfAborted(signal);
        if (progress.received_bytes > this.received) resyncsWithoutProgress = 0;
        this.received = progress.received_bytes;
        failures = 0;
        this.update({
          phase: "uploading",
          sentBytes: this.received,
          retryAttempt: 0,
          media: { ...this.snapshot.media!, received_bytes: this.received },
        });
      } catch (error) {
        if (signal.aborted) throw error;
        const code = errorCode(error);
        if (code === "offset_mismatch" || code === "invalid_signature" || code === "upload_closed") {
          // Ask the server where it stands (and for a fresh URL) instead of guessing.
          resyncsWithoutProgress += 1;
          if (resyncsWithoutProgress > MAX_RESYNCS_WITHOUT_PROGRESS) throw error;
          await this.withRetries(signal, () => this.resync(signal));
          if (code === "upload_closed" && this.snapshot.media?.status === "pending_upload") throw error;
          continue;
        }
        if (!isTransientError(error) || failures >= this.options.maxRetries) throw error;
        await this.backoff(signal, failures, error);
        failures += 1;
        await this.withRetries(signal, () => this.resync(signal));
      }
    }
  }

  private async waitForProcessing(signal: AbortSignal): Promise<void> {
    let media = this.snapshot.media!;
    if (media.status === "failed") throw new ApiError("http", "Le média a échoué.", { status: 409, code: "upload_closed" });
    if (media.status === "ready") {
      this.update({ phase: "done", sentBytes: this.file.size });
      return;
    }
    this.update({ phase: "processing", sentBytes: this.file.size });
    if (this.jobId) {
      const { job, timedOut } = await pollJob(this.options.api.job, this.jobId, {
        signal,
        intervalsMs: this.options.pollIntervalsMs,
        maxDurationMs: this.options.maxPollMs,
        sleep: this.options.sleep,
        now: this.options.now,
        onUpdate: (current) => this.update({ job: current }),
      });
      media = await this.options.api.get(media.id, signal);
      throwIfAborted(signal);
      if (job?.status === "failed" || media.status === "failed") {
        this.update({ phase: "failed", media, error: describeJobError(job?.error ?? media.error ?? null) });
        return;
      }
      this.update({ phase: "done", media, processingTimedOut: timedOut });
      return;
    }
    // Completed by an earlier request whose answer was lost: follow the media itself.
    const started = this.options.now();
    for (let attempt = 0; media.status === "processing"; attempt++) {
      if (this.options.now() - started >= this.options.maxPollMs) break;
      await this.options.sleep(delayFor(this.options.pollIntervalsMs, attempt), signal);
      media = await this.withRetries(signal, () => this.options.api.get(media.id, signal));
    }
    if (media.status === "failed") {
      this.update({ phase: "failed", media, error: describeJobError(media.error ?? null) });
      return;
    }
    this.update({ phase: "done", media, processingTimedOut: media.status === "processing" });
  }
}

export function createMediaUpload(file: UploadFile, options: UploadOptions): MediaUpload {
  return new MediaUpload(file, options);
}
