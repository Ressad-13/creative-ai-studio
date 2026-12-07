"use client";

import { useEffect, useState, type RefObject } from "react";
import type { MediaApi } from "@/services/media/media-api";
import { fetchThumbnailUrl } from "@/services/media/media-files";
import { findProjectCover } from "@/services/media/project-cover";

/**
 * blob: URL of a project's cover thumbnail, or null (none, loading or
 * failed: the caller shows an icon). Nothing is requested until the element
 * comes near the viewport (IntersectionObserver), so a long list does not
 * fetch every thumbnail at once. The URL is revoked on unmount.
 */
export function useProjectCover(api: MediaApi, projectId: string, ref: RefObject<Element | null>): string | null {
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (visible || !element) return;
    if (typeof IntersectionObserver === "undefined") {
      // Old browsers: load at once.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, visible]);

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    let created: string | null = null;
    findProjectCover(api, projectId, controller.signal)
      .then((media) => (media ? fetchThumbnailUrl(api, media.id, { signal: controller.signal }) : null))
      .then((objectUrl) => {
        if (!objectUrl) return;
        if (controller.signal.aborted) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        created = objectUrl;
        setUrl(objectUrl);
      })
      .catch(() => undefined); // The icon stays.
    return () => {
      controller.abort();
      if (created) URL.revokeObjectURL(created);
    };
  }, [api, projectId, visible]);

  return url;
}
