import { FINAL_JOB_STATUSES, type Job } from "@/types/media";
import { isTransientError } from "./errors";
import { delayFor, sleep as defaultSleep, throwIfAborted, type Sleep } from "./timing";

export interface PollJobOptions {
  signal?: AbortSignal;
  /** Delay before each new poll; the last value repeats. */
  intervalsMs?: readonly number[];
  /** Stop waiting after this long (the job continues on the server). */
  maxDurationMs?: number;
  /** Consecutive transient failures (network, 5xx) tolerated before giving up. */
  maxConsecutiveFailures?: number;
  onUpdate?: (job: Job) => void;
  sleep?: Sleep;
  now?: () => number;
}

export interface PollJobResult {
  /** Last job state seen (null only if no poll ever succeeded). */
  job: Job | null;
  /** True when maxDurationMs elapsed before the job finished. */
  timedOut: boolean;
}

export const DEFAULT_POLL_INTERVALS_MS = [500, 1000, 1500, 2000, 3000, 5000] as const;
export const DEFAULT_MAX_POLL_MS = 10 * 60_000;

export function isFinalJob(job: Job): boolean {
  return FINAL_JOB_STATUSES.includes(job.status);
}

/** Polls GET /api/v1/jobs/{id} until the job succeeds, fails or is cancelled. */
export async function pollJob(
  getJob: (id: string, signal?: AbortSignal) => Promise<Job>,
  jobId: string,
  {
    signal,
    intervalsMs = DEFAULT_POLL_INTERVALS_MS,
    maxDurationMs = DEFAULT_MAX_POLL_MS,
    maxConsecutiveFailures = 5,
    onUpdate,
    sleep = defaultSleep,
    now = Date.now,
  }: PollJobOptions = {},
): Promise<PollJobResult> {
  const started = now();
  let job: Job | null = null;
  let failures = 0;
  for (let attempt = 0; ; attempt++) {
    throwIfAborted(signal);
    try {
      job = await getJob(jobId, signal);
      failures = 0;
      onUpdate?.(job);
      if (isFinalJob(job)) return { job, timedOut: false };
    } catch (error) {
      if (signal?.aborted || !isTransientError(error)) throw error;
      failures += 1;
      if (failures > maxConsecutiveFailures) throw error;
    }
    if (now() - started >= maxDurationMs) return { job, timedOut: true };
    await sleep(delayFor(intervalsMs, attempt), signal);
  }
}
