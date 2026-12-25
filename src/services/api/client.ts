import { appConfig } from "@/config/app";
import type { ErrorDetail } from "@/types/accounts";

/**
 * Small typed HTTP client for the backend API.
 *
 * - JSON requests and responses, with a timeout (AbortController).
 * - Every failure is normalized into an ApiError with a `kind`, so the UI can
 *   explain what went wrong without inspecting raw exceptions: `network` and
 *   `timeout` (no answer) are distinct from `http` (the API answered with an
 *   error) and `invalid_response`.
 * - Tokens only travel in the Authorization header: never in URLs, error
 *   messages or logs. This module does not log anything.
 *
 * There is no fallback data: if the request fails, the caller receives the error.
 */
export type ApiErrorKind = "network" | "timeout" | "http" | "invalid_response";

export interface ApiErrorOptions {
  status?: number;
  /** Machine-readable code from the backend error body, when available. */
  code?: string;
  /** Field-level validation details (422), when available. */
  details?: ErrorDetail[];
  /** Seconds to wait before retrying (Retry-After header), when available. */
  retryAfter?: number;
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly code?: string;
  readonly details: ErrorDetail[];
  readonly retryAfter?: number;

  constructor(kind: ApiErrorKind, message: string, options: ApiErrorOptions = {}) {
    super(message);
    this.name = "ApiError";
    this.kind = kind;
    this.status = options.status;
    this.code = options.code;
    this.details = options.details ?? [];
    this.retryAfter = options.retryAfter;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface RequestOptions<T> {
  method?: HttpMethod;
  /** JSON-serializable request body. */
  body?: unknown;
  /** Extra headers (e.g. If-Match). */
  headers?: Record<string, string>;
  /** Bearer token, sent in the Authorization header only. */
  accessToken?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  /**
   * Validates and narrows the decoded JSON body; must throw on unexpected
   * shapes. Without it, the response body is ignored (e.g. 202 and 204).
   */
  parse?: (body: unknown) => T;
}

export interface ApiResult<T> {
  data: T;
  status: number;
  /** Measured round-trip time in milliseconds. */
  durationMs: number;
}

export interface ApiClientOptions {
  /** Base URL without a trailing slash, e.g. https://api.example.com. */
  baseUrl: string;
  timeoutMs: number;
  /** Injected for tests; defaults to the global fetch (resolved at call time). */
  fetch?: typeof fetch;
}

export interface ApiClient {
  request<T = undefined>(path: string, options?: RequestOptions<T>): Promise<ApiResult<T>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isErrorDetail(value: unknown): value is ErrorDetail {
  return (
    isRecord(value) &&
    Array.isArray(value.location) &&
    value.location.every((part) => typeof part === "string" || typeof part === "number") &&
    typeof value.message === "string"
  );
}

/** Reads `{"error": {"code", "message", "details"?}}`; tolerant of any other shape. */
export function parseErrorBody(body: unknown): { code?: string; message?: string; details: ErrorDetail[] } {
  if (!isRecord(body) || !isRecord(body.error)) return { details: [] };
  const { code, message, details } = body.error;
  return {
    code: typeof code === "string" ? code : undefined,
    message: typeof message === "string" ? message : undefined,
    details: Array.isArray(details) ? details.filter(isErrorDetail) : [],
  };
}

/**
 * Parses a Retry-After header (delta-seconds or HTTP date) into whole
 * seconds, never negative. Returns undefined when absent or invalid.
 */
export function parseRetryAfter(value: string | null | undefined, now: number = Date.now()): number | undefined {
  if (value === null || value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  // An HTTP-date always contains letters (day and month names, GMT); this
  // excludes values such as "-5" or "1.5" that Date.parse would accept.
  if (!/[a-z]/i.test(trimmed)) return undefined;
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.ceil((date - now) / 1000));
}

export function createApiClient({ baseUrl, timeoutMs: defaultTimeoutMs, fetch: fetchImpl }: ApiClientOptions): ApiClient {
  const doFetch: typeof fetch = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));

  async function request<T>(path: string, options: RequestOptions<T> = {}): Promise<ApiResult<T>> {
    const { method = "GET", body, headers = {}, accessToken, signal, timeoutMs = defaultTimeoutMs, parse } = options;
    const url = `${baseUrl}${path}`;

    // Combine the caller's signal (e.g. component unmount) with a timeout.
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const forwardAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    signal?.addEventListener("abort", forwardAbort, { once: true });

    const requestHeaders: Record<string, string> = { Accept: "application/json", ...headers };
    if (body !== undefined) requestHeaders["Content-Type"] = "application/json";
    if (accessToken) requestHeaders.Authorization = `Bearer ${accessToken}`;

    const timeoutError = () => new ApiError("timeout", `Pas de réponse en ${timeoutMs / 1000} s.`);
    const started = performance.now();
    try {
      let response: Response;
      try {
        response = await doFetch(url, {
          method,
          headers: requestHeaders,
          body: body === undefined ? undefined : JSON.stringify(body),
          cache: "no-store",
          signal: controller.signal,
        });
      } catch (cause) {
        if (timedOut) throw timeoutError();
        if (signal?.aborted) throw cause; // Cancelled by the caller: not an API failure.
        // fetch rejects with a TypeError for DNS, connection and CORS failures alike.
        throw new ApiError("network", "Impossible de joindre le serveur.");
      }

      if (!response.ok) {
        // Classify by status first: an error page from a proxy or gateway (often
        // HTML) is still an HTTP error, not an "invalid response". The backend's
        // JSON error body, when present, refines the message and adds the code.
        const errorBody = parseErrorBody(await response.json().catch(() => undefined));
        throw new ApiError("http", errorBody.message ?? `Le serveur a répondu avec l'erreur HTTP ${response.status}.`, {
          status: response.status,
          code: errorBody.code,
          details: errorBody.details,
          retryAfter: parseRetryAfter(response.headers.get("Retry-After")),
        });
      }

      if (!parse) {
        // The body, if any, is not needed (202/204).
        await response.body?.cancel().catch(() => undefined);
        return { data: undefined as T, status: response.status, durationMs: Math.round(performance.now() - started) };
      }

      let decoded: unknown;
      try {
        decoded = await response.json();
      } catch {
        if (timedOut) throw timeoutError();
        throw new ApiError("invalid_response", "Le serveur a renvoyé une réponse illisible.", {
          status: response.status,
        });
      }

      let data: T;
      try {
        data = parse(decoded);
      } catch {
        throw new ApiError("invalid_response", "La réponse du serveur n'a pas le format attendu.", {
          status: response.status,
        });
      }
      return { data, status: response.status, durationMs: Math.round(performance.now() - started) };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", forwardAbort);
    }
  }

  return { request };
}

/** Client for the configured backend (NEXT_PUBLIC_API_URL). */
export const apiClient = createApiClient({ baseUrl: appConfig.apiBaseUrl, timeoutMs: appConfig.apiTimeoutMs });

/** GET helper used by the health check. */
export function apiGet<T>(
  path: string,
  options: { signal?: AbortSignal; timeoutMs?: number; parse: (body: unknown) => T },
): Promise<ApiResult<T>> {
  return apiClient.request(path, { ...options, method: "GET" });
}
