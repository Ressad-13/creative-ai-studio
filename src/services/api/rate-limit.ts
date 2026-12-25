import { isApiError } from "./client";

/**
 * API limits shared by every client (backend/app/core/body_limit.py and
 * rate_limit in backend/app/api/deps.py):
 *
 * - 413 `request_too_large`: the request body is above the server's limit
 *   (1 MiB by default). Never retried: the same request would be refused again.
 * - 429 (any code) with a Retry-After header: too many requests. A read can be
 *   retried once after the announced delay when that delay is short; longer
 *   waits are left to the user, with a message giving the delay.
 */
export const REQUEST_TOO_LARGE = "request_too_large";

/** Longest Retry-After (seconds) waited for automatically before giving the error to the user. */
export const MAX_AUTOMATIC_WAIT_SECONDS = 5;

export function isRequestTooLarge(error: unknown): boolean {
  return isApiError(error) && error.status === 413 && error.code === REQUEST_TOO_LARGE;
}

export function isRateLimited(error: unknown): boolean {
  return isApiError(error) && error.kind === "http" && error.status === 429;
}

/** Seconds announced by Retry-After on a 429, or undefined. */
export function retryAfterSeconds(error: unknown): number | undefined {
  return isRateLimited(error) && isApiError(error) ? error.retryAfter : undefined;
}

/** "Wait 12 s and try again." / "Attends un instant et réessaie." */
export function waitAdvice(error: unknown): string {
  const seconds = retryAfterSeconds(error);
  if (seconds === undefined || seconds <= 0) return "Attends un instant et réessaie.";
  if (seconds < 120) return `Attends ${seconds} s et réessaie.`;
  return `Attends environ ${Math.ceil(seconds / 60)} min et réessaie.`;
}

export type WaitFn = (ms: number, signal?: AbortSignal) => Promise<void>;

export const defaultWait: WaitFn = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export interface RateLimitRetryOptions {
  signal?: AbortSignal;
  wait?: WaitFn;
  maxWaitSeconds?: number;
}

/**
 * Runs a read and, when it is answered 429 with a Retry-After of at most
 * `maxWaitSeconds`, waits that long and tries once more. Any other failure
 * (and a second 429) goes to the caller unchanged. Only for safe requests
 * (GET): a write is never resent automatically.
 */
export async function withRateLimitRetry<T>(
  read: () => Promise<T>,
  { signal, wait = defaultWait, maxWaitSeconds = MAX_AUTOMATIC_WAIT_SECONDS }: RateLimitRetryOptions = {},
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    const seconds = retryAfterSeconds(error);
    if (seconds === undefined || seconds > maxWaitSeconds || signal?.aborted) throw error;
    await wait(seconds * 1000, signal);
    return read();
  }
}
