/**
 * The render queue of the Export Center (no DOM, unit-tested with fake
 * runners): jobs run one at a time in the order they were added (a phone
 * has the memory for one render at a time), each with its progress, and can
 * be cancelled while waiting or running. Finished jobs keep their result
 * until they are cleared.
 */

export type JobStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export interface JobResult {
  blob: Blob;
  filename: string;
  /** Set once the result was saved to the media library. */
  savedMediaId?: string;
}

export interface ExportJob {
  id: string;
  /** What is exported, for the list ("Lisbon trip"). */
  title: string;
  presetName: string;
  status: JobStatus;
  /** 0..1, or null while unknown. */
  progress: number | null;
  /** Short state shown under the progress ("Recording 0:12 / 0:40"). */
  detail: string;
  result: JobResult | null;
  error: string | null;
}

export interface JobContext {
  signal: AbortSignal;
  report: (progress: number | null, detail: string) => void;
}

/** Does the work of one job; throws to fail it (an AbortError when cancelled). */
export type JobRunner = (context: JobContext) => Promise<JobResult>;

/** Optional step after a successful render (e.g. saving to the library); its failure keeps the result. */
export type AfterRun = (job: ExportJob, result: JobResult, context: JobContext) => Promise<string | undefined>;

export class CancelledError extends Error {
  constructor() {
    super("Cancelled.");
    this.name = "AbortError";
  }
}

let counter = 0;
const nextId = () => `job-${Date.now().toString(36)}-${(counter += 1)}`;

export class ExportQueue {
  private jobs: ExportJob[] = [];
  private readonly runners = new Map<string, JobRunner>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly listeners = new Set<() => void>();
  private running = false;
  private snapshot: readonly ExportJob[] = [];

  private readonly after?: AfterRun;

  constructor(after?: AfterRun) {
    this.after = after;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  private emit() {
    this.snapshot = this.jobs.map((job) => ({ ...job }));
    for (const listener of this.listeners) listener();
  }

  private patch(id: string, patch: Partial<ExportJob>) {
    this.jobs = this.jobs.map((job) => (job.id === id ? { ...job, ...patch } : job));
    this.emit();
  }

  add(title: string, presetName: string, runner: JobRunner): string {
    const id = nextId();
    this.jobs = [...this.jobs, { id, title, presetName, status: "queued", progress: 0, detail: "En attente", result: null, error: null }];
    this.runners.set(id, runner);
    this.emit();
    void this.pump();
    return id;
  }

  cancel(id: string) {
    const job = this.jobs.find((item) => item.id === id);
    if (!job) return;
    if (job.status === "queued") {
      this.runners.delete(id);
      this.patch(id, { status: "cancelled", detail: "Annulé", progress: null });
    } else if (job.status === "running") {
      this.controllers.get(id)?.abort();
    }
  }

  cancelAll() {
    for (const job of this.jobs) if (job.status === "queued" || job.status === "running") this.cancel(job.id);
  }

  /** Removes finished, failed and cancelled jobs (their results are dropped). */
  clearFinished() {
    this.jobs = this.jobs.filter((job) => job.status === "queued" || job.status === "running");
    this.emit();
  }

  /** Marks a job's result as saved to the library. */
  markSaved(id: string, mediaId: string) {
    const job = this.jobs.find((item) => item.id === id);
    if (job?.result) this.patch(id, { result: { ...job.result, savedMediaId: mediaId } });
  }

  get busy(): boolean {
    return this.jobs.some((job) => job.status === "queued" || job.status === "running");
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const job = this.jobs.find((item) => item.status === "queued");
        if (!job) break;
        await this.run(job.id);
      }
    } finally {
      this.running = false;
    }
  }

  private async run(id: string) {
    const runner = this.runners.get(id);
    this.runners.delete(id);
    if (!runner) return;
    const controller = new AbortController();
    this.controllers.set(id, controller);
    const context: JobContext = {
      signal: controller.signal,
      report: (progress, detail) => {
        if (!controller.signal.aborted) this.patch(id, { progress: progress === null ? null : Math.min(1, Math.max(0, progress)), detail });
      },
    };
    this.patch(id, { status: "running", detail: "Démarrage", progress: 0 });
    try {
      const result = await runner(context);
      if (controller.signal.aborted) throw new CancelledError();
      this.patch(id, { status: "done", result, progress: 1, detail: "Terminé" });
      if (this.after) {
        const job = this.jobs.find((item) => item.id === id)!;
        try {
          const mediaId = await this.after(job, result, context);
          if (mediaId) this.markSaved(id, mediaId);
          this.patch(id, { detail: mediaId ? "Terminé, enregistré dans la bibliothèque" : "Terminé" });
        } catch (error) {
          this.patch(id, { detail: `Terminé, mais pas enregistré dans la bibliothèque : ${error instanceof Error ? error.message : "l'envoi a échoué"}` });
        }
      }
    } catch (error) {
      const cancelled = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
      this.patch(id, cancelled ? { status: "cancelled", detail: "Annulé", progress: null } : { status: "failed", error: error instanceof Error ? error.message : "L'export a échoué.", detail: "Échec", progress: null });
    } finally {
      this.controllers.delete(id);
    }
  }
}
