"use client";

import { useEffect, useMemo, useState } from "react";
import type { MediaApi } from "@/services/media/media-api";
import type { Media } from "@/types/media";
import { audioSupported, decodeAudio, peaksOf, recordingCache, type DecodedRecording } from "./audio-engine";
import { decodedDurationMs } from "./model/timeline";

/**
 * Recordings used by the clips of the mix: each media is fetched through its
 * signed download link and decoded in the browser (shared memory cache with
 * the single-recording editor). The originals are never changed.
 */
export interface LoadedRecording {
  recording: DecodedRecording;
  media: Media | null;
}

export type RecordingStatus = { status: "loading" } | { status: "ready"; loaded: LoadedRecording } | { status: "error"; reason: "network" | "missing" | "decode" | "unsupported" };

export async function loadRecording(api: MediaApi, mediaId: string, signal?: AbortSignal): Promise<LoadedRecording> {
  const media = await api.get(mediaId, signal).catch(() => null);
  const cached = recordingCache.get(mediaId);
  if (cached) return { recording: cached, media };
  if (!audioSupported()) throw Object.assign(new Error("unsupported"), { reason: "unsupported" });
  let bytes: ArrayBuffer;
  try {
    const link = await api.downloadLink(mediaId);
    const response = await fetch(link.url, { signal, cache: "no-store" });
    if (!response.ok) throw Object.assign(new Error("download"), { reason: response.status === 404 ? "missing" : "network" });
    bytes = await response.arrayBuffer();
  } catch (error) {
    if ((error as { reason?: string }).reason) throw error;
    throw Object.assign(new Error("download"), { reason: signal?.aborted ? "aborted" : "network" });
  }
  try {
    const buffer = await decodeAudio(bytes);
    const peaks = await peaksOf(buffer, signal);
    const recording = { buffer, peaks, durationMs: decodedDurationMs(buffer.duration) };
    recordingCache.set(mediaId, recording);
    return { recording, media };
  } catch (error) {
    if (signal?.aborted) throw error;
    throw Object.assign(new Error("decode"), { reason: "decode" });
  }
}

/** Puts a recording decoded elsewhere (a take just recorded, a cleaned version) in the cache. */
export function rememberRecording(mediaId: string, buffer: AudioBuffer, peaks: DecodedRecording["peaks"]) {
  recordingCache.set(mediaId, { buffer, peaks, durationMs: decodedDurationMs(buffer.duration) });
}

/** Length usable in a clip: the decoded length, bounded by the duration the server knows. */
export function usableDurationMs(loaded: LoadedRecording): number {
  const known = loaded.media?.duration_ms;
  return typeof known === "number" && known > 0 ? Math.min(loaded.recording.durationMs, known) : loaded.recording.durationMs;
}

export function useRecordings(api: MediaApi, mediaIds: readonly string[], attempt = 0): ReadonlyMap<string, RecordingStatus> {
  const key = [...new Set(mediaIds)].sort().join(",");
  const [statuses, setStatuses] = useState<ReadonlyMap<string, RecordingStatus>>(new Map());
  const ids = useMemo(() => (key ? key.split(",") : []), [key]);

  useEffect(() => {
    const controller = new AbortController();
    for (const id of ids) {
      loadRecording(api, id, controller.signal).then(
        (loaded) => {
          if (!controller.signal.aborted) setStatuses((current) => new Map(current).set(id, { status: "ready", loaded }));
        },
        (error: { reason?: string }) => {
          if (controller.signal.aborted || error.reason === "aborted") return;
          const reason = (error.reason ?? "network") as "network" | "missing" | "decode" | "unsupported";
          setStatuses((current) => new Map(current).set(id, { status: "error", reason }));
        },
      );
    }
    return () => controller.abort();
  }, [api, ids, attempt]);

  return useMemo(() => {
    const result = new Map<string, RecordingStatus>();
    for (const id of ids) result.set(id, statuses.get(id)?.status === "ready" || statuses.get(id)?.status === "error" ? statuses.get(id)! : { status: "loading" });
    return result;
  }, [ids, statuses]);
}
