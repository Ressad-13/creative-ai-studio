import { isApiError } from "@/services/api/client";
import { REQUEST_TOO_LARGE, waitAdvice } from "@/services/api/rate-limit";
import type { JobError } from "@/types/media";

/**
 * User-facing description of a media or job failure. `retryable` says whether
 * trying again (the same file, without changing anything) can succeed.
 * Server error messages of 5xx answers are never shown.
 */
export interface MediaErrorInfo {
  code: string;
  message: string;
  retryable: boolean;
}

const MESSAGES: Record<string, { message: string; retryable: boolean }> = {
  unsupported_media_type: {
    message: "This file type is not supported. Use JPEG, PNG, WebP, HEIC, TIFF, MP4, MOV, WebM, MP3, AAC, WAV, FLAC or OGG.",
    retryable: false,
  },
  file_too_large: { message: "This file is larger than the maximum upload size.", retryable: false },
  offset_mismatch: { message: "The upload got out of sync with the server. Try again to resume it.", retryable: true },
  checksum_mismatch: {
    message: "The uploaded file does not match its checksum (it changed or was corrupted during the upload). Upload it again.",
    retryable: false,
  },
  content_type_mismatch: {
    message: "The file content does not match its type (for example a renamed file). It was rejected.",
    retryable: false,
  },
  upload_incomplete: { message: "The server did not receive the whole file. Try again to resume the upload.", retryable: true },
  chunk_too_large: { message: "A part of the upload was larger than the server accepts. Try again to resume it.", retryable: true },
  upload_closed: { message: "This upload is no longer open on the server.", retryable: false },
  invalid_signature: { message: "The upload link expired. Try again to get a new one and resume.", retryable: true },
  invalid_content_range: { message: "The server refused a part of the upload.", retryable: false },
  range_not_satisfiable: { message: "The requested part of the file is not available.", retryable: false },
  media_not_ready: { message: "This file is not available yet: it is still being uploaded or checked.", retryable: true },
  thumbnail_not_ready: { message: "No thumbnail is available for this file yet.", retryable: true },
  invalid_cursor: { message: "The list position is no longer valid. Reload the library.", retryable: false },
  cursor_sort_mismatch: { message: "The sort order changed. Reload the library.", retryable: false },
  invalid_if_match: { message: "This file changed in the meantime. Reload the library and try again.", retryable: false },
  version_conflict: { message: "This file changed in the meantime. Reload the library and try again.", retryable: false },
  job_not_cancellable: { message: "This processing has already finished.", retryable: false },
  project_not_found: { message: "The selected project does not exist.", retryable: false },
  not_found: { message: "This file no longer exists.", retryable: false },
  [REQUEST_TOO_LARGE]: {
    message: "The request was too large for the server. Nothing was changed.",
    retryable: false,
  },
  // Job error codes (backend/app/services/previews.py, jobs.py).
  file_missing: { message: "The stored file is missing, so no thumbnail could be made.", retryable: false },
  media_not_found: { message: "The file no longer exists.", retryable: false },
  invalid_payload: { message: "The processing job was invalid.", retryable: false },
};

export function describeMediaError(error: unknown): MediaErrorInfo {
  if (!isApiError(error)) {
    return { code: "unexpected", message: "Something went wrong. Try again.", retryable: true };
  }
  if (error.kind === "network") {
    return { code: "network", message: "The server could not be reached. Check your connection and try again.", retryable: true };
  }
  if (error.kind === "timeout") {
    return { code: "timeout", message: "The server took too long to answer. Try again.", retryable: true };
  }
  if (error.kind === "invalid_response") {
    return { code: "invalid_response", message: "The server sent an unexpected answer. Try again later.", retryable: true };
  }
  if (error.status === 401) {
    return { code: "unauthorized", message: "Your session has ended. Sign in again.", retryable: false };
  }
  if (error.status === 429) {
    return { code: error.code ?? "too_many_requests", message: `Too many requests. ${waitAdvice(error)}`, retryable: true };
  }
  if (error.status === 413 && error.code !== "file_too_large" && error.code !== "chunk_too_large") {
    return { code: REQUEST_TOO_LARGE, ...MESSAGES[REQUEST_TOO_LARGE] };
  }
  const known = error.code ? MESSAGES[error.code] : undefined;
  if (known) return { code: error.code!, ...known };
  if (error.status !== undefined && error.status >= 500) {
    return { code: "server_error", message: "The server had a problem. Try again in a moment.", retryable: true };
  }
  return { code: error.code ?? "http_error", message: "The request was refused by the server.", retryable: false };
}

export function describeJobError(error: JobError | null): MediaErrorInfo {
  const known = error ? MESSAGES[error.code] : undefined;
  if (error && known) return { code: error.code, ...known };
  return { code: error?.code ?? "job_failed", message: "The file could not be processed (no thumbnail was made).", retryable: false };
}

/** Errors worth retrying automatically after a delay: no answer, 429 and 5xx. */
export function isTransientError(error: unknown): boolean {
  if (!isApiError(error)) return false;
  if (error.kind === "network" || error.kind === "timeout") return true;
  return error.kind === "http" && error.status !== undefined && (error.status === 429 || error.status >= 500);
}

export function errorCode(error: unknown): string | undefined {
  return isApiError(error) ? error.code : undefined;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException ? error.name === "AbortError" : (error as { name?: string })?.name === "AbortError";
}
