"use client";

import { useEffect, useState } from "react";
import { isApiError } from "@/services/api/client";
import type { MediaApi } from "@/services/media/media-api";
import type { Media } from "@/types/media";
import { audioSupported, decodeAudio, peaksOf, recordingCache, type DecodedRecording } from "./audio-engine";
import { decodedDurationMs } from "./model/timeline";

export type SourceAudioState =
  | { status: "none" }
  | { status: "loading"; phase: "download" | "decode" }
  | { status: "ready"; recording: DecodedRecording; media: Media | null; contentType: string }
  /** network: not fetched; missing: deleted from the library; decode: the browser cannot read the format; unsupported: no Web Audio. */
  | { status: "error"; reason: "network" | "missing" | "decode" | "unsupported"; contentType?: string; media?: Media | null };

/**
 * The recording of the project, fetched through its signed download link and
 * decoded in the browser with Web Audio (the server never decodes audio).
 * Decoded recordings and their peaks are cached in memory per media id. The
 * original is never changed or sent back.
 */
export function useSourceAudio(api: MediaApi, mediaId: string | null, attempt = 0): SourceAudioState {
  const [result, setResult] = useState<{ key: string; state: SourceAudioState } | null>(null);
  const key = `${mediaId}:${attempt}`;

  useEffect(() => {
    if (!mediaId) return;
    const controller = new AbortController();
    const setState = (state: SourceAudioState) => {
      if (!controller.signal.aborted) setResult({ key, state });
    };
    (async () => {
      const mediaPromise = api.get(mediaId, controller.signal).catch(() => null);
      if (!audioSupported()) {
        setState({ status: "error", reason: "unsupported", media: await mediaPromise });
        return;
      }
      const cached = recordingCache.get(mediaId);
      if (cached) {
        const media = await mediaPromise;
        setState({ status: "ready", recording: cached, media, contentType: media?.content_type ?? "" });
        return;
      }
      let bytes: ArrayBuffer;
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
        bytes = await response.arrayBuffer();
      } catch (error) {
        if (controller.signal.aborted) return;
        setState({ status: "error", reason: isApiError(error) && error.status === 404 ? "missing" : "network" });
        return;
      }
      setState({ status: "loading", phase: "decode" });
      let recording: DecodedRecording;
      try {
        const buffer = await decodeAudio(bytes);
        const peaks = await peaksOf(buffer, controller.signal);
        recording = { buffer, peaks, durationMs: decodedDurationMs(buffer.duration) };
      } catch {
        if (controller.signal.aborted) return;
        setState({ status: "error", reason: "decode", contentType, media: await mediaPromise });
        return;
      }
      recordingCache.set(mediaId, recording);
      setState({ status: "ready", recording, media: await mediaPromise, contentType });
    })();
    return () => controller.abort();
  }, [api, mediaId, key]);

  if (!mediaId) return { status: "none" };
  return result?.key === key ? result.state : { status: "loading", phase: "download" };
}

/**
 * Length used for editing: the decoded length, bounded by the duration the
 * server knows for the media (when it knows one), so trim and region points
 * are never refused as outside the media.
 */
export function editableDurationMs(recording: DecodedRecording, media: Media | null): number {
  const known = media?.duration_ms;
  return typeof known === "number" && known > 0 ? Math.min(recording.durationMs, known) : recording.durationMs;
}
