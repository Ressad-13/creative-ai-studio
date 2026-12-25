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
/** Image types the photo source accepts (the server checks again). */
export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,image/tiff,.heic,.heif";

const isImage = (media: Media) => media.status === "ready" && media.content_type.startsWith("image/");

interface SourcePickerProps {
  api: MediaApi;
  projectId: string;
  currentMediaId: string | null;
  disabled: boolean;
  onChoose: (media: Media) => void;
  onCancel?: () => void;
}

type ListState = { status: "loading" | "ready" | "error"; items: Media[]; nextCursor: string | null; error?: unknown; loadingMore?: boolean };

/**
 * Chooses the image the edits apply to: a ready image of the media library,
 * or a new upload (the media upload service, attached to the project). The
 * choice is sent as a photo.source operation by the caller.
 */
export function SourcePicker({ api, projectId, currentMediaId, disabled, onChoose, onCancel }: SourcePickerProps) {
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
      (page) => setList({ status: "ready", items: page.items.filter(isImage), nextCursor: page.next_cursor }),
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
        items: [...current.items, ...page.items.filter((item) => isImage(item) && !current.items.some((known) => known.id === item.id))],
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
      setUploadNotice("La photo est envoyée et encore en traitement. Choisis-la dans la liste dans un instant.");
      setAttempt((value) => value + 1);
    }
  }, []);
  const { queue, items: uploads } = useUploadQueue(api, onFinished);

  return (
    <section aria-labelledby="source-picker-title" className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="source-picker-title" className="text-base font-semibold text-fg">
            {currentMediaId ? "Changer la photo" : "Choisis une photo à retoucher"}
          </h2>
          <p className="mt-1 text-sm text-fg-muted">
            Choisis une image dans ta bibliothèque ou importe-la. Tes retouches ne modifient jamais le fichier d&apos;origine.
          </p>
        </div>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <label className={buttonClasses({ variant: "primary" }, "cursor-pointer self-start focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--focus-ring)]")}>
          <Icon name="upload" size={18} />
          Importer une photo
          <input
            type="file"
            accept={PHOTO_ACCEPT}
            className="sr-only"
            disabled={disabled}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) queue.add([file], projectId);
            }}
          />
        </label>
        <p className="text-xs text-fg-subtle">JPEG, PNG, WebP, HEIC ou TIFF. Les photos HEIC ne se retouchent que dans les navigateurs qui savent les afficher (comme Safari).</p>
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
          <Alert tone="info" title="Encore en traitement">
            {uploadNotice}
          </Alert>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Depuis ta bibliothèque</h3>
        {list.status === "loading" ? (
          <div role="status" aria-live="polite" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            <span className="sr-only">Chargement de tes images…</span>
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="aspect-square" />
            ))}
          </div>
        ) : list.status === "error" ? (
          <div className="flex flex-col items-start gap-2">
            <Alert tone="danger" title="Tes images n'ont pas pu être chargées">
              {describeMediaError(list.error).message}
            </Alert>
            <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
              Réessayer
            </Button>
          </div>
        ) : list.items.length === 0 ? (
          <p className="text-sm text-fg-muted">Aucune image prête dans ta bibliothèque pour l&apos;instant. Importe une photo pour commencer.</p>
        ) : (
          <>
            <ul aria-label="Images" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {list.items.map((media) => (
                <li key={media.id}>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-pressed={media.id === currentMediaId}
                    aria-label={`Retoucher ${media.filename}${media.id === currentMediaId ? " (photo actuelle)" : ""}`}
                    onClick={() => onChoose(media)}
                    className="group flex w-full flex-col overflow-hidden rounded-md border border-line bg-surface-raised text-left hover:border-line-strong disabled:opacity-60 aria-pressed:border-accent"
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
                {list.loadingMore ? "Chargement…" : "Afficher plus"}
              </Button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
