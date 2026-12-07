"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { defaultChunkTransport } from "@/services/media/chunk-transport";
import type { MediaApi } from "@/services/media/media-api";
import { UploadQueue, type QueueItem } from "@/services/media/upload-queue";

const empty: readonly QueueItem[] = [];

/** One upload queue per mounted library; work in flight is aborted on unmount. */
export function useUploadQueue(api: MediaApi, onFinished: (item: QueueItem) => void) {
  const [queue] = useState(() => new UploadQueue({ api, transport: defaultChunkTransport() }));
  useEffect(() => queue.onFinish(onFinished), [queue, onFinished]);
  useEffect(() => () => queue.dispose(), [queue]);
  const items = useSyncExternalStore(queue.subscribe, queue.getSnapshot, () => empty);
  return { queue, items };
}
