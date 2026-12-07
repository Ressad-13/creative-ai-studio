"use client";

import { useEffect, useState } from "react";
import { isApiError } from "@/services/api/client";
import type { MediaApi } from "@/services/media/media-api";
import { decodeImage, type DecodedImage } from "./canvas-renderer";

export type SourceImageState =
  | { status: "none" }
  | { status: "loading" }
  | { status: "ready"; decoded: DecodedImage; contentType: string }
  /** network: the file could not be fetched; missing: deleted from the library; decode: the browser cannot read the format. */
  | { status: "error"; reason: "network" | "missing" | "decode"; contentType?: string };

/**
 * The original image of the project, fetched through its signed download link
 * and decoded in the browser (the Content-Security-Policy allows blob: images
 * and connections to the API origin). The original is never re-encoded or sent
 * back: the edits only change the preview.
 */
export function useSourceImage(api: MediaApi, mediaId: string | null, attempt = 0): SourceImageState {
  const [result, setResult] = useState<{ key: string; state: SourceImageState } | null>(null);
  const key = `${mediaId}:${attempt}`;

  useEffect(() => {
    if (!mediaId) return;
    const controller = new AbortController();
    let decoded: DecodedImage | null = null;
    const setState = (state: SourceImageState) => setResult({ key, state });
    (async () => {
      let blob: Blob;
      let contentType = "";
      try {
        const link = await api.downloadLink(mediaId);
        const response = await fetch(link.url, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          setState({ status: "error", reason: response.status === 404 ? "missing" : "network" });
          return;
        }
        contentType = response.headers.get("Content-Type") ?? "";
        blob = await response.blob();
      } catch (error) {
        if (controller.signal.aborted) return;
        setState({ status: "error", reason: isApiError(error) && error.status === 404 ? "missing" : "network" });
        return;
      }
      try {
        decoded = await decodeImage(blob);
      } catch {
        if (!controller.signal.aborted) setState({ status: "error", reason: "decode", contentType });
        return;
      }
      if (controller.signal.aborted) {
        decoded.release();
        return;
      }
      setState({ status: "ready", decoded, contentType });
    })();
    return () => {
      controller.abort();
      decoded?.release();
    };
  }, [api, mediaId, key]);

  if (!mediaId) return { status: "none" };
  return result?.key === key ? result.state : { status: "loading" };
}
