"use client";

import { useEffect, useState } from "react";
import type { MediaApi } from "@/services/media/media-api";
import type { Media } from "@/types/media";

/** Content types the server's image nodes can decode (backend workflows_images.INPUT_FORMATS). */
export const PROCESSABLE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/tiff"]);

export type LibraryImages = { status: "loading" } | { status: "error" } | { status: "ready"; items: Media[] };

/** The user's ready images that a workflow can process (first 100, newest first). */
export function useLibraryImages(api: MediaApi): LibraryImages {
  const [state, setState] = useState<LibraryImages>({ status: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    api.list({ kind: "image", status: "ready", limit: 100 }, controller.signal).then(
      (page) => setState({ status: "ready", items: page.items.filter((item) => PROCESSABLE_IMAGE_TYPES.has(item.content_type)) }),
      () => {
        if (!controller.signal.aborted) setState({ status: "error" });
      },
    );
    return () => controller.abort();
  }, [api]);
  return state;
}
