import type { Media } from "@/types/media";
import type { MediaApi } from "./media-api";
import { sha256OfBlob } from "./sha256";
import type { UploadFile } from "./upload";

/**
 * Resuming uploads after a page reload (MED-016).
 *
 * The browser cannot keep a File across page loads, so the server is the
 * memory: every upload declared with POST /api/v1/media stays a media in
 * `pending_upload` with its received_bytes until it is completed or deleted.
 * After a reload the library lists those media; to continue one, the user
 * picks the file again, which is checked against the media (name, size, then
 * SHA-256, the same checksum the server verifies on complete) before the
 * upload engine continues from the server's received_bytes (upload.ts,
 * `resumeFrom`). Nothing about the file is stored in the browser.
 */
export const PENDING_PAGE_SIZE = 200;
/** Pages scanned when the backend ignores ?status= and returns every media. */
export const PENDING_MAX_PAGES = 5;

export interface PendingUploads {
  items: Media[];
  /** False when the scan stopped with pages left (only with a backend that ignores ?status=). */
  complete: boolean;
}

/**
 * The user's unfinished uploads, newest first. Asks the server for
 * ?status=pending_upload and also filters on `status`, so it works with a
 * backend that does not know the parameter (then it scans a few pages).
 */
export async function listPendingUploads(
  api: Pick<MediaApi, "list">,
  { projectId = null, signal, maxPages = PENDING_MAX_PAGES }: { projectId?: string | null; signal?: AbortSignal; maxPages?: number } = {},
): Promise<PendingUploads> {
  const items: Media[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const result = await api.list({ projectId, status: "pending_upload", limit: PENDING_PAGE_SIZE, cursor }, signal);
    for (const media of result.items) {
      if (media.status === "pending_upload" && !seen.has(media.id)) {
        seen.add(media.id);
        items.push(media);
      }
    }
    cursor = result.next_cursor;
    if (!cursor) return { items, complete: true };
  }
  return { items, complete: false };
}

export type ResumeCheck =
  | { ok: true; checksum: string }
  | { ok: false; reason: "name"; expected: string; actual: string }
  | { ok: false; reason: "size"; expected: number; actual: number }
  | { ok: false; reason: "checksum" };

export type HashFn = (file: Blob, options: { signal: AbortSignal; onProgress: (bytes: number) => void }) => Promise<string>;

/**
 * Checks that `file` is the file of the pending `media`: same name and size
 * first (instant), then the same SHA-256 (reads the whole file). A different
 * file is refused, never uploaded into another file's media.
 */
export async function checkResumeFile(
  file: UploadFile,
  media: Pick<Media, "filename" | "size_bytes" | "checksum_sha256">,
  {
    signal = new AbortController().signal,
    onProgress = () => undefined,
    hash = (blob, options) => sha256OfBlob(blob, options),
  }: { signal?: AbortSignal; onProgress?: (bytes: number) => void; hash?: HashFn } = {},
): Promise<ResumeCheck> {
  if (file.name !== media.filename) return { ok: false, reason: "name", expected: media.filename, actual: file.name };
  if (file.size !== media.size_bytes) return { ok: false, reason: "size", expected: media.size_bytes, actual: file.size };
  const checksum = (await hash(file, { signal, onProgress })).toLowerCase();
  if (checksum !== media.checksum_sha256.toLowerCase()) return { ok: false, reason: "checksum" };
  return { ok: true, checksum };
}
