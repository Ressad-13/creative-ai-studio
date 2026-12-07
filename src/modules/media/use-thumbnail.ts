"use client";

import { useEffect, useState } from "react";
import type { MediaApi } from "@/services/media/media-api";
import { fetchThumbnailUrl } from "@/services/media/media-files";
import type { Media } from "@/types/media";

/**
 * blob: URL of a media thumbnail (fetched through its signed link), or null
 * while loading, when there is none or when it could not be loaded. The URL
 * is revoked when the media changes or the component unmounts.
 */
export function useThumbnail(api: MediaApi, media: Pick<Media, "id" | "thumbnail_available" | "version">): string | null {
  const [url, setUrl] = useState<{ key: string; url: string } | null>(null);
  const key = `${media.id}:${media.version}`;
  const available = media.thumbnail_available;

  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    let created: string | null = null;
    fetchThumbnailUrl(api, media.id, { signal: controller.signal })
      .then((objectUrl) => {
        if (controller.signal.aborted) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        created = objectUrl;
        setUrl({ key, url: objectUrl });
      })
      .catch(() => undefined); // The placeholder icon stays.
    return () => {
      controller.abort();
      if (created) URL.revokeObjectURL(created);
    };
  }, [api, media.id, key, available]);

  return available && url?.key === key ? url.url : null;
}
