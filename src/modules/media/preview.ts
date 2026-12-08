import type { Media } from "@/types/media";

/**
 * Why a file has no preview, for people. The server makes thumbnails only for
 * JPEG, PNG, WebP and TIFF; HEIC, camera RAW, video and audio are never decoded on the server
 * and the original file is always kept. null when there is nothing to explain
 * (preview available, being made, or the media failed: its error says why).
 */
export function previewUnavailableMessage(media: Pick<Media, "preview">): string | null {
  const { status, reason } = media.preview;
  if (status !== "unavailable") return null;
  switch (reason) {
    case "heic":
      return "Preview unavailable for HEIC photos. The original is kept.";
    case "raw":
      return "Preview unavailable for RAW photos. The original is kept.";
    case "video":
      return "Preview unavailable for videos. The original is kept.";
    case "audio":
      return "Preview unavailable for audio files. The original is kept.";
    case "not_generated":
      return "No preview was made for this image. The original is kept.";
    default:
      return "Preview unavailable for this format. The original is kept.";
  }
}
