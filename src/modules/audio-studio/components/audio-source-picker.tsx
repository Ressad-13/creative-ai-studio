"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBytes, formatDuration } from "@/modules/media/format";
import { UploadQueueList } from "@/modules/media/components/upload-queue-list";
import { useUploadQueue } from "@/modules/media/use-upload-queue";
import { describeMediaError } from "@/services/media/errors";
import type { MediaApi } from "@/services/media/media-api";
import type { QueueItem } from "@/services/media/upload-queue";
import type { Media } from "@/types/media";

const PAGE_SIZE = 50;
/** Audio types the media library accepts (the server checks again). */
export const AUDIO_ACCEPT = "audio/mpeg,audio/mp4,audio/aac,audio/wav,audio/x-wav,audio/flac,audio/ogg,.mp3,.m4a,.aac,.wav,.flac,.ogg,.oga";

export const isReadyAudio = (media: Media) => media.status === "ready" && media.content_type.toLowerCase().startsWith("audio/");

interface AudioSourcePickerProps {
  api: MediaApi;
  projectId: string;
  currentMediaId: string | null;
  disabled: boolean;
  onChoose: (media: Media) => void;
  onCancel?: () => void;
  /** Texts when the picker is used for something else than the recording to edit (e.g. a clip of the mix). */
  title?: string;
  description?: string;
  chooseVerb?: string;
}

type ListState = { status: "loading" | "ready" | "error"; items: Media[]; nextCursor: string | null; error?: unknown; loadingMore?: boolean };

/**
 * Chooses the recording the edits apply to: a ready audio file of the media
 * library, or a new upload (the media upload service, attached to the
 * project). The caller sends the choice as an audio.source operation.
 */
export function AudioSourcePicker({ api, projectId, currentMediaId, disabled, onChoose, onCancel, title, description, chooseVerb = "Modifier" }: AudioSourcePickerProps) {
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
      (page) => setList({ status: "ready", items: page.items.filter(isReadyAudio), nextCursor: page.next_cursor }),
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
        items: [...current.items, ...page.items.filter((item) => isReadyAudio(item) && !current.items.some((known) => known.id === item.id))],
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
      setUploadNotice("L'enregistrement est envoyé et encore en traitement. Choisis-le dans la liste dans un instant.");
      setAttempt((value) => value + 1);
    }
  }, []);
  const { queue, items: uploads } = useUploadQueue(api, onFinished);

  return (
    <section aria-labelledby="audio-source-title" className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="audio-source-title" className="text-base font-semibold text-fg">
            {title ?? (currentMediaId ? "Changer l'enregistrement" : "Choisis un enregistrement à monter")}
          </h2>
          <p className="mt-1 text-sm text-fg-muted">
            {description ?? "Choisis un son dans ta bibliothèque ou importe-le. Tes modifications ne changent jamais le fichier d'origine."}
          </p>
        </div>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <label
          className={buttonClasses(
            { variant: "primary" },
            "cursor-pointer self-start focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--focus-ring)]",
          )}
        >
          <Icon name="upload" size={18} />
          Importer un enregistrement
          <input
            type="file"
            accept={AUDIO_ACCEPT}
            className="sr-only"
            disabled={disabled}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) queue.add([file], projectId);
            }}
          />
        </label>
        <p className="text-xs text-fg-subtle">
          MP3, M4A/AAC, WAV, FLAC ou Ogg. L&apos;enregistrement est décodé par ton navigateur : certains formats (comme AAC ou Ogg) ne se lisent pas partout.
        </p>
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
          <div role="status" aria-live="polite" className="flex flex-col gap-2">
            <span className="sr-only">Chargement de tes enregistrements…</span>
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : list.status === "error" ? (
          <div className="flex flex-col items-start gap-2">
            <Alert tone="danger" title="Tes enregistrements n'ont pas pu être chargés">
              {describeMediaError(list.error).message}
            </Alert>
            <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
              Réessayer
            </Button>
          </div>
        ) : list.items.length === 0 ? (
          <p className="text-sm text-fg-muted">
            {list.nextCursor ? "Aucun enregistrement prêt dans cette page de ta bibliothèque." : "Aucun enregistrement prêt dans ta bibliothèque pour l'instant. Importes-en un pour commencer."}
          </p>
        ) : (
          <ul aria-label="Enregistrements" className="flex flex-col gap-2">
            {list.items.map((media) => {
              const duration = formatDuration(media.duration_ms);
              const current = media.id === currentMediaId;
              return (
                <li key={media.id}>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-pressed={current}
                    aria-label={`${chooseVerb} ${media.filename}${current ? " (enregistrement actuel)" : ""}`}
                    onClick={() => onChoose(media)}
                    className="flex min-h-14 w-full items-center gap-3 rounded-md border border-line bg-surface-raised px-3 py-2 text-left hover:border-line-strong disabled:opacity-60 aria-pressed:border-accent"
                  >
                    <Icon name="audio" size={20} className="shrink-0 text-fg-subtle" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-fg">{media.filename}</span>
                      <span className="block text-xs text-fg-muted">
                        {[media.content_type, duration, formatBytes(media.size_bytes)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {list.status !== "loading" && list.nextCursor && (
          <Button variant="secondary" className="self-start" aria-disabled={list.loadingMore || undefined} onClick={() => void loadMore()}>
            {list.loadingMore ? "Chargement…" : "Afficher plus"}
          </Button>
        )}
      </div>
    </section>
  );
}
