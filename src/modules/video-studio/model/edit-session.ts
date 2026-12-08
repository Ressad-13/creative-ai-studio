import type { ProjectOperation } from "@/types/projects";
import type { VideoState } from "@/types/video";
import type { AppendEditRequest, AppendOutcome, HistoryOutcome, RecentOperations } from "@/services/projects/projects-api";
import { mergeVideoOperations } from "./operations";
import { applyVideoOperation, emptyTimeline, fromVideoState, type TimelineState, type VideoOperationInput } from "./timeline";

/**
 * Edit session of one video project: the backend video state is the source of
 * truth; the session layers local, optimistic operations on top of it.
 *
 *   shown timeline = confirmed timeline + pending operations
 *
 * - apply(operation): checked against the shown timeline with the replay
 *   mirror (an operation that would be ignored is refused locally), queued
 *   with its own client_operation_id and sent after a short debounce, one at a
 *   time, each with base_sequence = head (resent once with the same id after a
 *   transport failure, by the projects service). Consecutive moves, trims or
 *   volume changes of the same clip not sent yet are merged.
 * - sequence_conflict (another tab or device moved the head): the timeline is
 *   reloaded; the operation is rebased once on the new head when it still
 *   applies (absolute values), otherwise the queue is dropped. A second
 *   conflict drops the queue.
 * - undo()/redo(): the queue is sent first, then the backend undo/redo; the
 *   timeline and the short history are reloaded afterwards.
 *
 * No DOM: timers and the backend are injected (unit-tested in Node).
 */
export interface VideoEditBackend {
  getVideoState(projectId: string, signal?: AbortSignal): Promise<VideoState>;
  appendEdit(projectId: string, request: AppendEditRequest): Promise<AppendOutcome>;
  undo(projectId: string, baseSequence: number): Promise<HistoryOutcome>;
  redo(projectId: string, baseSequence: number): Promise<HistoryOutcome>;
  listRecentOperations(projectId: string, options: { beforeSequence: number; count?: number; signal?: AbortSignal }): Promise<RecentOperations>;
}

export type SessionErrorAction = "load" | "edit" | "undo" | "redo" | "refresh";

export type SessionNotice =
  | { kind: "nothing_to_undo" }
  | { kind: "nothing_to_redo" }
  /** The head moved elsewhere; the timeline was reloaded (and the edit rebased when `rebased`). */
  | { kind: "conflict"; rebased: boolean }
  | { kind: "undone"; operation: ProjectOperation }
  | { kind: "redone"; operation: ProjectOperation };

export interface PendingOperation extends VideoOperationInput {
  clientOperationId: string;
}

export interface VideoEditSnapshot {
  status: "loading" | "ready" | "error";
  confirmed: VideoState | null;
  headSequence: number;
  timeline: TimelineState;
  pending: readonly PendingOperation[];
  saving: boolean;
  history: { busy: "undo" | "redo" | null; canUndo: boolean; canRedo: boolean };
  recent: readonly ProjectOperation[];
  error: { action: SessionErrorAction; error: unknown } | null;
  notice: SessionNotice | null;
}

export interface VideoEditSessionOptions {
  projectId: string;
  backend: VideoEditBackend;
  newId?: () => string;
  debounceMs?: number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  historySize?: number;
}

export const HISTORY_REVERT = "history.revert";

export class VideoEditSession {
  private readonly projectId: string;
  private readonly backend: VideoEditBackend;
  private readonly newId: () => string;
  private readonly debounceMs: number;
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly historySize: number;
  private readonly listeners = new Set<() => void>();

  private confirmed: VideoState | null = null;
  private confirmedTimeline: TimelineState = emptyTimeline();
  private head = 0;
  private status: VideoEditSnapshot["status"] = "loading";
  private queue: PendingOperation[] = [];
  private inFlight = 0;
  private timer: unknown = null;
  private sending: Promise<void> | null = null;
  private busy: "undo" | "redo" | null = null;
  private recent: ProjectOperation[] = [];
  private unavailable: { undo?: number; redo?: number } = {};
  private error: VideoEditSnapshot["error"] = null;
  private notice: SessionNotice | null = null;
  private refreshGeneration = 0;
  private disposed = false;
  private snapshot: VideoEditSnapshot;

  constructor(options: VideoEditSessionOptions) {
    this.projectId = options.projectId;
    this.backend = options.backend;
    this.newId = options.newId ?? (() => globalThis.crypto.randomUUID());
    this.debounceMs = options.debounceMs ?? 300;
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.historySize = options.historySize ?? 12;
    this.snapshot = this.buildSnapshot();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): VideoEditSnapshot => this.snapshot;

  /** Generates ids for new clips (crypto.randomUUID by default). */
  createId(): string {
    return this.newId();
  }

  private emit() {
    if (this.disposed) return;
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }

  private shownTimeline(): TimelineState {
    return this.queue.reduce<TimelineState>((state, operation) => applyVideoOperation(state, operation).state, this.confirmedTimeline);
  }

  private buildSnapshot(): VideoEditSnapshot {
    const ready = this.status === "ready";
    const latest = this.recent[0]?.sequence === this.head ? this.recent[0] : undefined;
    const idle = this.busy === null;
    return {
      status: this.status,
      confirmed: this.confirmed,
      headSequence: this.head,
      timeline: this.shownTimeline(),
      pending: [...this.queue],
      saving: this.queue.length > 0 || this.sending !== null,
      history: {
        busy: this.busy,
        canUndo: ready && idle && (this.head > 0 || this.queue.length > 0) && this.unavailable.undo !== this.head,
        canRedo: ready && idle && this.queue.length === 0 && latest?.type === HISTORY_REVERT && this.unavailable.redo !== this.head,
      },
      recent: this.recent,
      error: this.error,
      notice: this.notice,
    };
  }

  // --- Loading -------------------------------------------------------------

  async load(signal?: AbortSignal): Promise<void> {
    this.disposed = false;
    this.status = "loading";
    this.error = null;
    this.emit();
    try {
      const state = await this.backend.getVideoState(this.projectId, signal);
      if (signal?.aborted) return;
      this.acceptState(state);
      this.status = "ready";
      this.emit();
      await this.loadRecent();
    } catch (error) {
      if (signal?.aborted || this.disposed) return;
      this.status = "error";
      this.error = { action: "load", error };
      this.emit();
    }
  }

  private acceptState(state: VideoState) {
    this.confirmed = state;
    this.confirmedTimeline = fromVideoState(state);
    this.head = state.head_sequence;
  }

  private async loadRecent() {
    try {
      const page = await this.backend.listRecentOperations(this.projectId, { beforeSequence: this.head + 1, count: this.historySize });
      this.recent = page.items;
      this.emit();
    } catch {
      // The short history is informative only; undo/redo still work (the API decides).
    }
  }

  /** Reloads the backend timeline (and the short history); ignored when the head moved forward meanwhile. */
  async refresh(): Promise<void> {
    const generation = ++this.refreshGeneration;
    try {
      const state = await this.backend.getVideoState(this.projectId);
      if (this.disposed || generation !== this.refreshGeneration) return;
      if (state.head_sequence < this.head) return;
      this.acceptState(state);
      this.emit();
      await this.loadRecent();
    } catch (error) {
      if (this.disposed) return;
      this.error = { action: "refresh", error };
      this.emit();
    }
  }

  // --- Editing -------------------------------------------------------------

  /**
   * Queues an operation when it applies to the shown timeline; returns false
   * (and queues nothing) when it would be ignored, or before the timeline is loaded.
   */
  apply(operation: VideoOperationInput, { immediate = false }: { immediate?: boolean } = {}): boolean {
    if (this.status !== "ready" || this.busy) return false;
    if (!applyVideoOperation(this.shownTimeline(), operation).applied) return false;
    this.enqueue(operation);
    this.error = null;
    this.notice = null;
    this.emit();
    if (immediate) void this.flush();
    else this.schedule();
    return true;
  }

  private enqueue(operation: VideoOperationInput) {
    const last = this.queue.at(-1);
    if (last && this.queue.length > this.inFlight) {
      const merged = mergeVideoOperations(last, operation);
      if (merged) {
        this.queue[this.queue.length - 1] = { ...merged, clientOperationId: last.clientOperationId };
        return;
      }
    }
    this.queue.push({ type: operation.type, parameters: operation.parameters, clientOperationId: this.newId() });
  }

  private schedule() {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.flush();
    }, this.debounceMs);
  }

  /** Sends the queued operations now; resolves when the queue is empty (or was dropped). */
  flush(): Promise<void> {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    if (this.sending) return this.sending;
    if (this.queue.length === 0) return Promise.resolve();
    this.sending = this.drain().finally(() => {
      this.sending = null;
      this.emit();
    });
    this.emit();
    return this.sending;
  }

  private async drain() {
    let conflicts = 0;
    while (this.queue.length > 0) {
      const operation = this.queue[0];
      this.inFlight = 1;
      let outcome: AppendOutcome;
      try {
        outcome = await this.backend.appendEdit(this.projectId, {
          type: operation.type,
          parameters: operation.parameters,
          baseSequence: this.head,
          clientOperationId: operation.clientOperationId,
        });
      } catch (error) {
        this.inFlight = 0;
        this.queue = [];
        this.error = { action: "edit", error };
        this.emit();
        await this.refresh();
        return;
      }
      this.inFlight = 0;
      if (outcome.status === "sequence_conflict") {
        conflicts += 1;
        await this.refresh();
        // Rebase once, and only when the operation still applies to the new head.
        const rebased = conflicts <= 1 && applyVideoOperation(this.confirmedTimeline, operation).applied;
        if (!rebased) this.queue = [];
        else this.queue[0] = { ...operation, clientOperationId: this.newId() };
        this.notice = { kind: "conflict", rebased };
        this.emit();
        continue;
      }
      conflicts = 0;
      const stored = outcome.operation;
      this.queue.shift();
      this.head = Math.max(this.head, stored.sequence);
      this.confirmedTimeline = applyVideoOperation(this.confirmedTimeline, stored).state;
      this.recent = [stored, ...this.recent.filter((item) => item.sequence !== stored.sequence)].slice(0, this.historySize);
      this.emit();
    }
    if (!this.disposed) await this.refresh();
  }

  // --- History -------------------------------------------------------------

  undo(): Promise<void> {
    return this.runHistory("undo");
  }

  redo(): Promise<void> {
    return this.runHistory("redo");
  }

  private async runHistory(kind: "undo" | "redo") {
    if (this.status !== "ready" || this.busy) return;
    this.busy = kind;
    this.error = null;
    this.notice = null;
    this.emit();
    try {
      await this.flush();
      const outcome = kind === "undo" ? await this.backend.undo(this.projectId, this.head) : await this.backend.redo(this.projectId, this.head);
      switch (outcome.status) {
        case "applied":
          this.notice = { kind: kind === "undo" ? "undone" : "redone", operation: outcome.operation };
          this.head = Math.max(this.head, outcome.operation.sequence);
          break;
        case "nothing_to_undo":
          this.unavailable = { ...this.unavailable, undo: this.head };
          this.notice = { kind: "nothing_to_undo" };
          break;
        case "nothing_to_redo":
          this.unavailable = { ...this.unavailable, redo: this.head };
          this.notice = { kind: "nothing_to_redo" };
          break;
        case "sequence_conflict":
          this.notice = { kind: "conflict", rebased: false };
          break;
      }
    } catch (error) {
      this.error = { action: kind, error };
    }
    this.busy = null;
    this.emit();
    await this.refresh();
  }

  clearNotice() {
    if (!this.notice && !this.error) return;
    this.notice = null;
    this.error = null;
    this.emit();
  }

  /** Stops timers; queued operations are sent right away (best effort, e.g. when the page is left). */
  dispose() {
    if (this.queue.length > 0) void this.flush();
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    this.disposed = true;
  }
}
