"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Skeleton } from "@/components/ui/skeleton";
import { describeMediaError } from "@/services/media/errors";
import type { MediaApi } from "@/services/media/media-api";
import type { QueueItem } from "@/services/media/upload-queue";
import type { Media } from "@/types/media";
import { MediaThumbnail } from "@/modules/media/components/media-grid";
import { UploadQueueList } from "@/modules/media/components/upload-queue-list";
import { useUploadQueue } from "@/modules/media/use-upload-queue";

const PAGE_SIZE = 24;
/** Video types a clip accepts (the server checks the bytes again). */
export const VIDEO_ACCEPT = "video/mp4,video/quicktime,video/webm,.mp4,.m4v,.mov,.webm,audio/mpeg,audio/mp4,audio/aac,audio/wav,audio/ogg,audio/flac,.mp3,.m4a,.aac,.wav,.ogg,.flac";

/** Ready videos and sound files (sound files go on the audio tracks). */
const isVideo = (media: Media) => media.status === "ready" && (media.content_type.startsWith("video/") || media.content_type.startsWith("audio/"));

interface ClipPickerProps {
  api: MediaApi;
  projectId: string;
  disabled: boolean;
  onChoose: (media: Media) => void;
  onCancel?: () => void;
}

type ListState = { status: "loading" | "ready" | "error"; items: Media[]; nextCursor: string | null; error?: unknown; loadingMore?: boolean };

/**
 * Chooses a video to add as a clip: a ready video of the media library, or a
 * new upload (the media upload service, attached to the project). The caller
 * sends the video.clip_add operation.
 */
export function ClipPicker({ api, projectId, disabled, onChoose, onCancel }: ClipPickerProps) {
  const [list, setList] = useState<ListState>({ status: "loading", items: [], nextCursor: null });
  const [attempt, setAttempt] = useState(0);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const chooseRef = useRef(onChoose);
  useEffect(() => {
    chooseRef.current = onChoose;
  });

  useEffect(() => {
    const controller = new AbortController();
    api.list({ status: "ready", limit: PAGE_SIZE }, controller.signal).then(
      (page) => setList({ status: "ready", items: page.items.filter(isVideo), nextCursor: page.next_cursor }),
      (error: unknown) => {
        if (!controller.signal.aborted) setList({ status: "error", items: [], nextCursor: null, error });
      },
    );
    return () => controller.abort();
  }, [api, attempt]);

  const loadMore = async () => {
    if (!list.nextCursor || list.loadingMore) return;
    setList((current) => ({ ...current, loadingMore: true }));
    try {
      const page = await api.list({ status: "ready", limit: PAGE_SIZE, cursor: list.nextCursor });
      setList((current) => ({
        status: "ready",
        items: [...current.items, ...page.items.filter((item) => isVideo(item) && !current.items.some((known) => known.id === item.id))],
        nextCursor: page.next_cursor,
      }));
    } catch (error) {
      setList((current) => ({ ...current, loadingMore: false, error }));
    }
  };

  const onFinished = useCallback((item: QueueItem) => {
    const { snapshot } = item;
    if (snapshot.phase !== "done" || !snapshot.media) return;
    if (snapshot.media.status === "ready") {
      setUploadNotice(null);
      chooseRef.current(snapshot.media);
    } else {
      setUploadNotice("The video was uploaded and is still being processed. Choose it from the list in a moment.");
      setAttempt((value) => value + 1);
    }
  }, []);
  const { queue, items: uploads } = useUploadQueue(api, onFinished);

  return (
    <section aria-labelledby="clip-picker-title" className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="clip-picker-title" className="text-base font-semibold text-fg">
            Add a clip
          </h2>
          <p className="mt-1 text-sm text-fg-muted">
            Pick a video or a sound file from your media library, or upload one. Sound files go on the audio tracks. Your edits never change the original file.
          </p>
        </div>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <label className={buttonClasses({ variant: "primary" }, "cursor-pointer self-start focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--focus-ring)]")}>
          <Icon name="upload" size={18} />
          Upload a video
          <input
            type="file"
            accept={VIDEO_ACCEPT}
            className="sr-only"
            disabled={disabled}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) queue.add([file], projectId);
            }}
          />
        </label>
        <p className="text-xs text-fg-subtle">Video: MP4, MOV or WebM. Sound: MP3, M4A, WAV, OGG or FLAC. The preview plays in your browser: HEVC (H.265) videos, common on iPhone, play in Safari but not in every browser.</p>
        {uploads.length > 0 && (
          <UploadQueueList
            items={uploads}
            onPause={(id) => queue.pause(id)}
            onResume={(id) => queue.resume(id)}
            onCancel={(id) => void queue.cancel(id)}
            onClearFinished={() => queue.clearFinished()}
          />
        )}
        {uploadNotice && (
          <Alert tone="info" title="Still processing">
            {uploadNotice}
          </Alert>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">From your media library</h3>
        {list.status === "loading" ? (
          <div role="status" aria-live="polite" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            <span className="sr-only">Loading your videos…</span>
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="aspect-square" />
            ))}
          </div>
        ) : list.status === "error" ? (
          <div className="flex flex-col items-start gap-2">
            <Alert tone="danger" title="Your videos could not be loaded">
              {describeMediaError(list.error).message}
            </Alert>
            <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
              Try again
            </Button>
          </div>
        ) : list.items.length === 0 ? (
          <p className="text-sm text-fg-muted">No ready videos in your library yet. Upload a video to start.</p>
        ) : (
          <>
            <ul aria-label="Videos" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {list.items.map((media) => (
                <li key={media.id}>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={`Add ${media.filename}`}
                    onClick={() => onChoose(media)}
                    className="group flex w-full flex-col overflow-hidden rounded-md border border-line bg-surface-raised text-left hover:border-line-strong disabled:opacity-60"
                  >
                    <span className="relative block aspect-square w-full overflow-hidden">
                      <MediaThumbnail api={api} media={media} />
                    </span>
                    <span className="truncate px-2 py-1.5 text-xs text-fg-muted">{media.filename}</span>
                  </button>
                </li>
              ))}
            </ul>
            {list.nextCursor && (
              <Button variant="secondary" className="self-start" aria-disabled={list.loadingMore || undefined} onClick={() => void loadMore()}>
                {list.loadingMore ? "Loading…" : "Load more"}
              </Button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
