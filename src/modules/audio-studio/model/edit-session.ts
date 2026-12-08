import type { AudioState } from "@/types/audio";
import type { ProjectOperation } from "@/types/projects";
import type { AppendEditRequest, AppendOutcome, HistoryOutcome, RecentOperations } from "@/services/projects/projects-api";
import { applyAudioOperation, diffAudioStates, mergeAudioOperations, mergeKey, type AudioOperationInput } from "./operations";
import { emptyAudioState, fromAudioState, type AudioEditState } from "./state";

/**
 * Edit session of one audio project: the backend audio state is the source
 * of truth; the session layers local, optimistic changes on top of it.
 *
 *   shown state = draft ?? (confirmed state + pending operations)
 *
 * - preview(state): a slider or a handle moves; nothing is sent (draft).
 * - commit(state?): the control is released; the difference with the current
 *   state becomes audio.* operations (absolute values; one per changed scalar
 *   type, one per changed region, regions named by client UUIDs), queued and
 *   sent after a short debounce, one at a time, each with base_sequence = head
 *   and its own client_operation_id (resent once with the same id after a
 *   transport failure). Queued operations with the same key (type, region)
 *   that are not sent yet are merged.
 * - sequence_conflict: the state is reloaded and the operation rebased once
 *   on the new head; a second conflict drops the queue. Any other refusal
 *   (e.g. region_not_found, time_outside_media) drops the queue and reloads.
 * - undo()/redo(): the queue is sent first, then the backend undo/redo; the
 *   state and the short history are reloaded afterwards.
 *
 * Same design as the photo studio session (src/modules/photo-studio/model/
 * edit-session.ts). No DOM: timers and the backend are injected.
 */
export interface AudioEditBackend {
  getAudioState(projectId: string, signal?: AbortSignal): Promise<AudioState>;
  appendEdit(projectId: string, request: AppendEditRequest): Promise<AppendOutcome>;
  undo(projectId: string, baseSequence: number): Promise<HistoryOutcome>;
  redo(projectId: string, baseSequence: number): Promise<HistoryOutcome>;
  listRecentOperations(projectId: string, options: { beforeSequence: number; count?: number; signal?: AbortSignal }): Promise<RecentOperations>;
}

export type SessionErrorAction = "load" | "edit" | "undo" | "redo" | "refresh";

export type SessionNotice =
  | { kind: "nothing_to_undo" }
  | { kind: "nothing_to_redo" }
  /** The head moved elsewhere; the state was reloaded (and the edit rebased when `rebased`). */
  | { kind: "conflict"; rebased: boolean }
  | { kind: "undone"; operation: ProjectOperation }
  | { kind: "redone"; operation: ProjectOperation };

export interface PendingOperation extends AudioOperationInput {
  clientOperationId: string;
}

export interface AudioEditSnapshot {
  status: "loading" | "ready" | "error";
  /** Last state confirmed by the backend (null until loaded). */
  confirmed: AudioState | null;
  headSequence: number;
  /** The state to show: draft, or confirmed + pending operations. */
  state: AudioEditState;
  /** True while a control is moving (local preview only). */
  previewing: boolean;
  pending: readonly PendingOperation[];
  /** True while operations are queued or being sent. */
  saving: boolean;
  history: { busy: "undo" | "redo" | null; canUndo: boolean; canRedo: boolean };
  /** The latest operations, newest first (a short list). */
  recent: readonly ProjectOperation[];
  error: { action: SessionErrorAction; error: unknown } | null;
  notice: SessionNotice | null;
}

export interface AudioEditSessionOptions {
  projectId: string;
  backend: AudioEditBackend;
  newId?: () => string;
  /** Delay between a commit and the send (more commits in that time are merged). */
  debounceMs?: number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** Operations listed in the short history. */
  historySize?: number;
}

export const HISTORY_REVERT = "history.revert";

export class AudioEditSession {
  private readonly projectId: string;
  private readonly backend: AudioEditBackend;
  private readonly newId: () => string;
  private readonly debounceMs: number;
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly historySize: number;
  private readonly listeners = new Set<() => void>();

  private confirmed: AudioState | null = null;
  private confirmedEdit: AudioEditState = emptyAudioState();
  private head = 0;
  private status: AudioEditSnapshot["status"] = "loading";
  private draft: AudioEditState | null = null;
  private queue: PendingOperation[] = [];
  /** Number of operations at the front of the queue already handed to the backend. */
  private inFlight = 0;
  private timer: unknown = null;
  private sending: Promise<void> | null = null;
  private busy: "undo" | "redo" | null = null;
  private recent: ProjectOperation[] = [];
  /** Head at which the backend answered nothing_to_undo / nothing_to_redo. */
  private unavailable: { undo?: number; redo?: number } = {};
  private error: AudioEditSnapshot["error"] = null;
  private notice: SessionNotice | null = null;
  private refreshGeneration = 0;
  private disposed = false;
  private snapshot: AudioEditSnapshot;

  constructor(options: AudioEditSessionOptions) {
    this.projectId = options.projectId;
    this.backend = options.backend;
    this.newId = options.newId ?? (() => globalThis.crypto.randomUUID());
    this.debounceMs = options.debounceMs ?? 250;
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.historySize = options.historySize ?? 12;
    this.snapshot = this.buildSnapshot();
  }

  // --- Store interface (useSyncExternalStore) ------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): AudioEditSnapshot => this.snapshot;

  private emit() {
    if (this.disposed) return;
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }

  private committedState(): AudioEditState {
    return this.queue.reduce<AudioEditState>((state, operation) => applyAudioOperation(state, operation), this.confirmedEdit);
  }

  private buildSnapshot(): AudioEditSnapshot {
    const ready = this.status === "ready";
    const latest = this.recent[0]?.sequence === this.head ? this.recent[0] : undefined;
    const idle = this.busy === null;
    return {
      status: this.status,
      confirmed: this.confirmed,
      headSequence: this.head,
      state: this.draft ?? this.committedState(),
      previewing: this.draft !== null,
      pending: [...this.queue],
      saving: this.queue.length > 0 || this.sending !== null,
      history: {
        busy: this.busy,
        canUndo: ready && idle && (this.head > 0 || this.queue.length > 0) && this.unavailable.undo !== this.head,
        // The API can only redo right after an undo (a history.revert at the head) with nothing new queued.
        canRedo: ready && idle && this.queue.length === 0 && latest?.type === HISTORY_REVERT && this.unavailable.redo !== this.head,
      },
      recent: this.recent,
      error: this.error,
      notice: this.notice,
    };
  }

  // --- Loading -------------------------------------------------------------

  async load(signal?: AbortSignal): Promise<void> {
    // A disposed session can be loaded again (React mounts effects twice in development).
    this.disposed = false;
    this.status = "loading";
    this.error = null;
    this.emit();
    try {
      const state = await this.backend.getAudioState(this.projectId, signal);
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

  private acceptState(state: AudioState) {
    this.confirmed = state;
    this.confirmedEdit = fromAudioState(state);
    this.head = state.head_sequence;
  }

  private async loadRecent() {
    try {
      const page = await this.backend.listRecentOperations(this.projectId, {
        beforeSequence: this.head + 1,
        count: this.historySize,
      });
      this.recent = page.items;
      this.emit();
    } catch {
      // The short history is informative only; undo/redo still work (the API decides).
    }
  }

  /** Reloads the backend state (and the short history); ignored when the head moved forward meanwhile. */
  async refresh(): Promise<void> {
    const generation = ++this.refreshGeneration;
    try {
      const state = await this.backend.getAudioState(this.projectId);
      if (this.disposed || generation !== this.refreshGeneration) return;
      // Heads only grow: an older answer was overtaken by an append that finished meanwhile.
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

  /** Local preview while a control moves (nothing is sent). */
  preview(state: AudioEditState) {
    if (this.status !== "ready") return;
    this.draft = state;
    this.emit();
  }

  /** Drops the local preview (e.g. Escape while dragging). */
  cancelPreview() {
    if (this.draft === null) return;
    this.draft = null;
    this.emit();
  }

  /**
   * Commits `state` (or the current preview): its difference with the
   * committed state is queued as audio.* operations. Returns the queued
   * operations (empty when nothing changed).
   */
  commit(state?: AudioEditState): AudioOperationInput[] {
    if (this.status !== "ready") return [];
    const target = state ?? this.draft;
    this.draft = null;
    if (!target) {
      this.emit();
      return [];
    }
    const operations = diffAudioStates(this.committedState(), target);
    for (const operation of operations) this.enqueue(operation);
    this.error = null;
    this.notice = null;
    this.emit();
    if (operations.length > 0) this.schedule();
    return operations;
  }

  private enqueue(operation: AudioOperationInput) {
    const last = this.queue.at(-1);
    // Merge into the last queued operation when it has not been handed to the backend yet.
    if (last && this.queue.length > this.inFlight && mergeKey(last) === mergeKey(operation)) {
      const merged = mergeAudioOperations(last, operation);
      this.queue[this.queue.length - 1] = { ...merged, clientOperationId: last.clientOperationId };
      return;
    }
    this.queue.push({ ...operation, clientOperationId: this.newId() });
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
    // Keeps going after dispose(): the queue is still sent (no more notifications).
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
        const rebased = conflicts <= 1;
        if (!rebased) this.queue = [];
        else this.queue[0] = { ...operation, clientOperationId: this.newId() };
        this.notice = { kind: "conflict", rebased };
        this.emit();
        await this.refresh();
        continue;
      }
      conflicts = 0;
      const stored = outcome.operation;
      this.queue.shift();
      this.head = Math.max(this.head, stored.sequence);
      this.confirmedEdit = applyAudioOperation(this.confirmedEdit, stored);
      this.recent = [stored, ...this.recent.filter((item) => item.sequence !== stored.sequence)].slice(0, this.historySize);
      this.emit();
    }
    // The backend is the source of truth: align with its replayed state.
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
    this.draft = null;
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
