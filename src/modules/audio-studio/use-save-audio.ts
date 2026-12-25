"use client";

import { useCallback, useRef } from "react";
import { useUploadQueue } from "@/modules/media/use-upload-queue";
import type { MediaApi } from "@/services/media/media-api";
import type { QueueItem } from "@/services/media/upload-queue";
import type { Media } from "@/types/media";
import { encodeWav, type WavBitDepth } from "./model/dsp/wav";

/**
 * Saves audio produced in the browser (a cleaned recording, a microphone take,
 * an exported mix) as a new media of the library: encoded to PCM WAV in JS,
 * then sent with the media upload service (resumable, checked by the server).
 * Resolves with the media once ready; the originals are never replaced.
 */
export class SaveError extends Error {
  constructor(
    message: string,
    readonly item: QueueItem | null,
  ) {
    super(message);
  }
}

export function wavFile(channels: readonly Float32Array[], sampleRate: number, filename: string, bitDepth: WavBitDepth = 16): File {
  return new File([encodeWav(channels, sampleRate, bitDepth)], filename, { type: "audio/wav" });
}

export function useSaveAudio(api: MediaApi, projectId: string) {
  const pending = useRef(new Map<string, { resolve: (media: Media) => void; reject: (error: Error) => void }>());
  const onFinished = useCallback((item: QueueItem) => {
    const waiter = pending.current.get(item.id);
    if (!waiter) return;
    pending.current.delete(item.id);
    const { snapshot } = item;
    if (snapshot.phase === "done" && snapshot.media?.status === "ready") waiter.resolve(snapshot.media);
    else if (snapshot.phase === "done") waiter.reject(new SaveError("Le fichier est envoyé et encore en traitement. Il apparaîtra dans ta bibliothèque dans un instant.", item));
    else waiter.reject(new SaveError(snapshot.error?.message ?? "Le fichier n'a pas pu être envoyé.", item));
  }, []);
  const { queue, items } = useUploadQueue(api, onFinished);

  const saveFile = useCallback(
    (file: File) =>
      new Promise<Media>((resolve, reject) => {
        const [item] = queue.add([file], projectId);
        pending.current.set(item.id, { resolve, reject });
      }),
    [queue, projectId],
  );

  return { queue, items, saveFile };
}
