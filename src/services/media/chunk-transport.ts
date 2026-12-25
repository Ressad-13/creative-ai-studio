import { ApiError, parseErrorBody, parseRetryAfter } from "@/services/api/client";
import type { UploadProgress } from "@/types/media";
import { parseUploadProgress } from "./parsers";

/**
 * Sends one chunk to the signed upload URL: PUT with Content-Range, no bearer
 * token (the URL carries an HMAC signature). Failures are normalized into the
 * same ApiError kinds as the JSON client (network, timeout, http with the
 * backend code, invalid_response).
 */
export interface ChunkRequest {
  url: string;
  body: Blob;
  contentRange: string;
  signal: AbortSignal;
  /** Bytes of this chunk sent so far (when the transport can report it). */
  onProgress?: (loadedBytes: number) => void;
}

export type ChunkTransport = (request: ChunkRequest) => Promise<UploadProgress>;

/** Abort a chunk when no byte was sent for this long (slow mobile links stay alive). */
export const CHUNK_STALL_TIMEOUT_MS = 60_000;
/** fetch cannot report upload progress, so the fetch transport uses a total limit. */
export const CHUNK_FETCH_TIMEOUT_MS = 5 * 60_000;

function abortError(): DOMException {
  return new DOMException("L'envoi a été interrompu.", "AbortError");
}

function httpError(status: number, body: unknown, retryAfter: string | null): ApiError {
  const parsed = parseErrorBody(body);
  return new ApiError("http", parsed.message ?? `Le serveur a répondu avec l'erreur HTTP ${status}.`, {
    status,
    code: parsed.code,
    details: parsed.details,
    retryAfter: parseRetryAfter(retryAfter),
  });
}

function decodeProgress(status: number, body: unknown): UploadProgress {
  try {
    return parseUploadProgress(body);
  } catch {
    throw new ApiError("invalid_response", "La réponse du serveur n'a pas le format attendu.", { status });
  }
}

/** Transport over fetch (no intermediate progress); used in tests and where XHR is unavailable. */
export function createFetchTransport(
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
  timeoutMs = CHUNK_FETCH_TIMEOUT_MS,
): ChunkTransport {
  return async ({ url, body, contentRange, signal, onProgress }) => {
    if (signal.aborted) throw abortError();
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const forward = () => controller.abort();
    signal.addEventListener("abort", forward, { once: true });
    try {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "PUT",
          headers: { "Content-Range": contentRange, "Content-Type": "application/octet-stream", Accept: "application/json" },
          body,
          cache: "no-store",
          signal: controller.signal,
        });
      } catch {
        if (signal.aborted) throw abortError();
        if (timedOut) throw new ApiError("timeout", "L'envoi de cette partie n'a pas fini à temps.");
        throw new ApiError("network", "La connexion a été perdue pendant l'envoi.");
      }
      const decoded: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw httpError(response.status, decoded, response.headers.get("Retry-After"));
      onProgress?.(body.size);
      return decodeProgress(response.status, decoded);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", forward);
    }
  };
}

/** Browser transport over XMLHttpRequest, which reports upload progress within a chunk. */
export function createXhrTransport(stallTimeoutMs = CHUNK_STALL_TIMEOUT_MS): ChunkTransport {
  return ({ url, body, contentRange, signal, onProgress }) =>
    new Promise<UploadProgress>((resolve, reject) => {
      if (signal.aborted) {
        reject(abortError());
        return;
      }
      const xhr = new XMLHttpRequest();
      let stalled = false;
      let stallTimer: ReturnType<typeof setTimeout> | undefined;
      const armStallTimer = () => {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          stalled = true;
          xhr.abort();
        }, stallTimeoutMs);
      };
      const cleanup = () => {
        clearTimeout(stallTimer);
        signal.removeEventListener("abort", onAbort);
      };
      const onAbort = () => xhr.abort();

      xhr.open("PUT", url);
      xhr.setRequestHeader("Content-Range", contentRange);
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.setRequestHeader("Accept", "application/json");
      xhr.responseType = "text";
      xhr.upload.onprogress = (event) => {
        armStallTimer();
        onProgress?.(Math.min(event.loaded, body.size));
      };
      xhr.onload = () => {
        cleanup();
        let decoded: unknown;
        try {
          decoded = xhr.responseText ? JSON.parse(xhr.responseText) : undefined;
        } catch {
          decoded = undefined;
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          reject(httpError(xhr.status, decoded, xhr.getResponseHeader("Retry-After")));
          return;
        }
        try {
          resolve(decodeProgress(xhr.status, decoded));
        } catch (error) {
          reject(error);
        }
      };
      xhr.onerror = () => {
        cleanup();
        reject(new ApiError("network", "La connexion a été perdue pendant l'envoi."));
      };
      xhr.onabort = () => {
        cleanup();
        if (stalled) reject(new ApiError("timeout", "L'envoi est bloqué : rien n'a été envoyé depuis un moment."));
        else reject(abortError());
      };
      signal.addEventListener("abort", onAbort, { once: true });
      armStallTimer();
      xhr.send(body);
    });
}

export function defaultChunkTransport(): ChunkTransport {
  return typeof XMLHttpRequest === "undefined" ? createFetchTransport() : createXhrTransport();
}
