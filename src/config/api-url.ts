/**
 * Resolution of the backend URL (NEXT_PUBLIC_API_URL).
 *
 * Dependency-free so it can be shared by next.config.ts (build-time
 * validation, CSP), the application code and the unit tests.
 *
 * A production build has no implicit default: without NEXT_PUBLIC_API_URL it
 * fails instead of silently pointing every browser at localhost.
 */
/** Default backend URL for `next dev` and tests only. */
export const DEVELOPMENT_API_URL = "http://localhost:8000";

export class ApiUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiUrlError";
  }
}

/**
 * @param value NEXT_PUBLIC_API_URL.
 * @param fallback Used when `value` is empty. Callers pass DEVELOPMENT_API_URL
 *   outside production and `undefined` in production, so that the localhost
 *   string is not even present in production bundles.
 */
export function resolveApiBaseUrl(value: string | undefined, fallback?: string): string {
  const raw = value?.trim() || fallback;
  if (!raw) {
    throw new ApiUrlError(
      "NEXT_PUBLIC_API_URL must be set for a production build (the backend URL called by browsers, e.g. https://api.example.com).",
    );
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ApiUrlError(`NEXT_PUBLIC_API_URL is not an absolute URL: ${JSON.stringify(raw)}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ApiUrlError("NEXT_PUBLIC_API_URL must use http:// or https://.");
  }
  if (url.username || url.password) {
    throw new ApiUrlError("NEXT_PUBLIC_API_URL must not contain credentials (it is public).");
  }
  if (url.search || url.hash) {
    throw new ApiUrlError("NEXT_PUBLIC_API_URL must not contain a query string or fragment.");
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

/** Origin of the backend, for the Content-Security-Policy connect-src directive. */
export function apiOrigin(apiBaseUrl: string): string {
  return new URL(apiBaseUrl).origin;
}
