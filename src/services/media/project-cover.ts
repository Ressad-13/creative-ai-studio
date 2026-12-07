import type { Media } from "@/types/media";
import type { MediaApi } from "./media-api";

/**
 * Cover of a project for the dashboard (DSH): its most recent media when it
 * is a ready image with a thumbnail, else null (the UI shows a neutral icon).
 * GET /api/v1/media?project_id=…&status=ready&limit=1; `status` is also
 * checked here, for a backend that ignores the parameter.
 */
export function isCoverCandidate(media: Pick<Media, "status" | "thumbnail_available" | "content_type">): boolean {
  return media.status === "ready" && media.thumbnail_available && media.content_type.startsWith("image/");
}

export async function findProjectCover(api: Pick<MediaApi, "list">, projectId: string, signal?: AbortSignal): Promise<Media | null> {
  const page = await api.list({ projectId, status: "ready", limit: 1 }, signal);
  const first = page.items[0];
  return first && first.project_id === projectId && isCoverCandidate(first) ? first : null;
}
