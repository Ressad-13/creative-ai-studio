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
      return "Pas d'aperçu pour les photos HEIC. L'original est conservé.";
    case "raw":
      return "Pas d'aperçu pour les photos RAW. L'original est conservé.";
    case "video":
      return "Pas d'aperçu pour les vidéos. L'original est conservé.";
    case "audio":
      return "Pas d'aperçu pour les sons. L'original est conservé.";
    case "not_generated":
      return "Aucun aperçu n'a été créé pour cette image. L'original est conservé.";
    default:
      return "Pas d'aperçu pour ce format. L'original est conservé.";
  }
}
