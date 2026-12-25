import { ApiError } from "@/services/api/client";
import type { MediaApi } from "./media-api";

/**
 * Thumbnails and downloads through signed links.
 *
 * Thumbnails are fetched (connect-src allows the API origin) and shown from a
 * blob: URL, because the Content-Security-Policy img-src only allows 'self',
 * data: and blob: (src/config/security-headers.ts). The caller must revoke
 * the returned URL with URL.revokeObjectURL when it is no longer shown.
 */
export async function fetchThumbnailUrl(
  api: MediaApi,
  mediaId: string,
  { signal, fetchImpl = (input, init) => globalThis.fetch(input, init) }: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<string> {
  const link = await api.thumbnailLink(mediaId, signal);
  let response: Response;
  try {
    response = await fetchImpl(link.url, { signal, cache: "no-store" });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError("network", "La miniature n'a pas pu être chargée.");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new ApiError("http", "La miniature n'a pas pu être chargée.", {
      status: response.status,
      code: response.status === 404 ? "thumbnail_not_ready" : undefined,
    });
  }
  return URL.createObjectURL(await response.blob());
}

/**
 * Starts the download of the original file: the signed URL answers with
 * Content-Disposition: attachment, so navigating to it downloads the file
 * without leaving the page (navigation is not restricted by connect-src).
 */
export async function downloadMedia(api: MediaApi, mediaId: string): Promise<void> {
  const link = await api.downloadLink(mediaId);
  const anchor = document.createElement("a");
  anchor.href = link.url;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}
