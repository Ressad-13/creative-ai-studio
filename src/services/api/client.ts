import { appConfig } from "@/config/app";

/**
 * Minimal HTTP client for the backend API.
 *
 * Every failure is normalized into an ApiError with a `kind`, so the UI can
 * explain what went wrong without inspecting raw exceptions. There is no
 * fallback data: if the request fails, the caller receives the error.
 */
export type ApiErrorKind = "network" | "timeout" | "http" | "invalid_response";

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  /** Machine-readable code from the backend error body, when available. */
  readonly code?: string;

  constructor(kind: ApiErrorKind, message: string, options: { status?: number; code?: string } = {}) {
    super(message);
    this.name = "ApiError";
    this.kind = kind;
    this.status = options.status;
    this.code = options.code;
  }
}

interface RequestOptions<T> {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Validates and narrows the decoded JSON body. Must throw on unexpected shapes. */
  parse: (body: unknown) => T;
}

export interface ApiResult<T> {
  data: T;
  /** Measured round-trip time in milliseconds. */
  durationMs: number;
}

function readBackendError(body: unknown): { code?: string; message?: string } {
  if (typeof body === "object" && body !== null && "error" in body) {
    const error = (body as { error: unknown }).error;
    if (typeof error === "object" && error !== null) {
      const { code, message } = error as Record<string, unknown>;
      return {
        code: typeof code === "string" ? code : undefined,
        message: typeof message === "string" ? message : undefined,
      };
    }
  }
  return {};
}

export async function apiGet<T>(path: string, options: RequestOptions<T>): Promise<ApiResult<T>> {
  const { signal, timeoutMs = appConfig.apiTimeoutMs, parse } = options;
  const url = `${appConfig.apiBaseUrl}${path}`;

  // Combine the caller's signal (e.g. component unmount) with a timeout.
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const forwardAbort = () => controller.abort();
  signal?.addEventListener("abort", forwardAbort, { once: true });

  const started = performance.now();
  try {
    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      });
    } catch (cause) {
      if (timedOut) {
        throw new ApiError("timeout", `No response within ${timeoutMs / 1000} s.`);
      }
      if (signal?.aborted) throw cause; // Cancelled by the caller: not an API failure.
      // fetch rejects with a TypeError for DNS, connection and CORS failures alike.
      throw new ApiError("network", "The backend could not be reached.");
    }

    if (!response.ok) {
      // Classify by status first: an error page from a proxy or gateway (often
      // HTML) is still an HTTP error, not an "invalid response". The backend's
      // JSON error body, when present, only refines the message.
      const backendError = readBackendError(await response.json().catch(() => undefined));
      throw new ApiError(
        "http",
        backendError.message ?? `The backend responded with HTTP ${response.status}.`,
        { status: response.status, code: backendError.code },
      );
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ApiError("invalid_response", "The backend returned a non-JSON response.", {
        status: response.status,
      });
    }

    let data: T;
    try {
      data = parse(body);
    } catch {
      throw new ApiError("invalid_response", "The backend response did not match the expected format.");
    }
    return { data, durationMs: Math.round(performance.now() - started) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forwardAbort);
  }
}
