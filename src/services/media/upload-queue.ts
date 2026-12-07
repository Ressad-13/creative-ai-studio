import { ACTIVE_PHASES, FINISHED_PHASES, MediaUpload, type UploadFile, type UploadOptions, type UploadSnapshot } from "./upload";

/**
 * Queue of uploads. One upload uses the network at a time (better on mobile
 * links and for the server's synchronous checksum); an upload that is
 * processing on the server, paused or finished frees the slot for the next.
 */
export interface QueueItem {
  id: string;
  upload: MediaUpload;
  snapshot: UploadSnapshot;
}

export interface UploadQueueOptions extends Omit<UploadOptions, "projectId" | "resumeFrom"> {
  /** Uploads running at the same time (default 1). */
  concurrency?: number;
  /** Called once when an upload reaches done, failed or cancelled. */
  onFinished?: (item: QueueItem) => void;
}

let sequence = 0;

export class UploadQueue {
  private readonly options: UploadQueueOptions;
  private items: QueueItem[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly finished = new Set<string>();
  private readonly finishListeners = new Set<(item: QueueItem) => void>();

  constructor(options: UploadQueueOptions) {
    this.options = options;
  }

  getSnapshot = (): readonly QueueItem[] => this.items;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Listens to finished uploads (done, failed or cancelled); returns the unsubscribe function. */
  onFinish(listener: (item: QueueItem) => void): () => void {
    this.finishListeners.add(listener);
    return () => this.finishListeners.delete(listener);
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }

  add(files: Iterable<UploadFile>, projectId: string | null = null): QueueItem[] {
    return this.enqueue([...files].map((file) => new MediaUpload(file, { ...this.options, projectId })));
  }

  /**
   * Continues an upload declared in an earlier page load: `file` was picked
   * again by the user and checked against the pending media (resume.ts).
   */
  addResumed(file: UploadFile, resumeFrom: NonNullable<UploadOptions["resumeFrom"]>): QueueItem {
    return this.enqueue([new MediaUpload(file, { ...this.options, resumeFrom })])[0];
  }

  /** True when an upload of this queue already works on the media. */
  hasMedia(mediaId: string): boolean {
    return this.items.some((item) => item.upload.getSnapshot().media?.id === mediaId);
  }

  private enqueue(uploads: MediaUpload[]): QueueItem[] {
    const added: QueueItem[] = [];
    for (const upload of uploads) {
      sequence += 1;
      const id = `upload-${sequence}`;
      const item: QueueItem = { id, upload, snapshot: upload.getSnapshot() };
      upload.subscribe(() => this.onChange(id));
      added.push(item);
    }
    this.items = [...this.items, ...added];
    this.emit();
    this.pump();
    return added;
  }

  private onChange(id: string) {
    const item = this.items.find((entry) => entry.id === id);
    if (!item) return;
    const snapshot = item.upload.getSnapshot();
    this.items = this.items.map((entry) => (entry.id === id ? { ...entry, snapshot } : entry));
    this.emit();
    if (FINISHED_PHASES.includes(snapshot.phase) && !this.finished.has(id)) {
      this.finished.add(id);
      const finishedItem = { ...item, snapshot };
      this.options.onFinished?.(finishedItem);
      for (const listener of this.finishListeners) listener(finishedItem);
    } else if (!FINISHED_PHASES.includes(snapshot.phase)) {
      this.finished.delete(id);
    }
    this.pump();
  }

  private pump() {
    const concurrency = this.options.concurrency ?? 1;
    const isActive = (upload: MediaUpload) => {
      const { phase } = upload.getSnapshot();
      return ACTIVE_PHASES.includes(phase) || (phase === "queued" && upload.isRunning);
    };
    let active = this.items.filter((item) => isActive(item.upload)).length;
    for (const item of this.items) {
      if (active >= concurrency) break;
      if (item.upload.getSnapshot().phase === "queued" && !item.upload.isRunning) {
        active += 1;
        void item.upload.start();
      }
    }
  }

  pause(id: string) {
    this.find(id)?.upload.pause();
  }

  /** Resumes a paused upload, or retries a failed one, through the queue. */
  resume(id: string) {
    this.find(id)?.upload.requeue();
    this.pump();
  }

  cancel(id: string): Promise<void> {
    return this.find(id)?.upload.cancel() ?? Promise.resolve();
  }

  /** Removes finished uploads from the list. */
  clearFinished() {
    this.items = this.items.filter((item) => !FINISHED_PHASES.includes(item.upload.getSnapshot().phase));
    this.emit();
  }

  /** Stops everything (page left): work in flight is aborted, nothing is deleted on the server. */
  dispose() {
    for (const item of this.items) item.upload.stop();
    this.listeners.clear();
    this.finishListeners.clear();
  }

  private find(id: string) {
    return this.items.find((item) => item.id === id);
  }
}
