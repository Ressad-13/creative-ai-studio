"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { SessionManager } from "@/services/auth/session-manager";
import { describeMediaError } from "@/services/media/errors";
import { mediaApiFor } from "@/services/media/session-media-api";
import type { QueueItem } from "@/services/media/upload-queue";
import type { Media } from "@/types/media";
import { hasActiveFilters } from "../library-query";
import { useLibraryQuery } from "../use-library-query";
import { useMediaList } from "../use-media-list";
import { usePendingUploads } from "../use-pending-uploads";
import { useUploadQueue } from "../use-upload-queue";
import { MediaDetailPanel } from "./media-detail-panel";
import { MediaGrid } from "./media-grid";
import { PendingUploads } from "./pending-uploads";
import { Icon } from "@/components/ui/icon";
import { LibraryToolbar } from "./library-toolbar";
import { UploadDropzone } from "./upload-dropzone";
import { UploadQueueList } from "./upload-queue-list";

function noResultsMessage(search: string, otherFilters: boolean): string {
  if (!search) return "Aucun fichier ne correspond à ces filtres.";
  return `Aucun fichier ne correspond à \u00ab ${search} \u00bb${otherFilters ? " avec ces filtres" : ""}.`;
}

export function MediaLibrary({ manager }: { manager: SessionManager }) {
  const api = useMemo(() => mediaApiFor(manager), [manager]);
  const { query, ready, update } = useLibraryQuery();
  const { projectId } = query;
  const list = useMediaList(api, query, ready);
  const filtered = hasActiveFilters(query);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const { upsert, remove } = list;

  const onFinished = useCallback(
    (item: QueueItem) => {
      const media = item.snapshot.media;
      if (!media) return;
      if (item.snapshot.phase === "cancelled") remove(media.id);
      else upsert(media);
    },
    [upsert, remove],
  );
  const { queue, items: uploads } = useUploadQueue(api, onFinished);
  const pending = usePendingUploads(api, projectId, ready);
  // An unfinished upload resumed in this page is shown in the queue only.
  const pendingItems = pending.items.filter((media) => !uploads.some((item) => item.snapshot.media?.id === media.id));

  const visible = list.items;
  const selected = list.items.find((item) => item.id === selectedId) ?? null;

  const open = (media: Media, trigger: HTMLElement) => {
    returnFocus.current = trigger;
    setSelectedId(media.id);
  };

  const close = () => {
    setSelectedId(null);
    // After the modal dialog has closed (the page is inert until then). The card
    // may have been removed (deleted media): fall back to the grid heading.
    requestAnimationFrame(() => {
      const target = returnFocus.current?.isConnected ? returnFocus.current : document.getElementById("library-heading");
      target?.focus();
    });
  };

  return (
    <div className="flex flex-col gap-8">
      {projectId ? (
        <Alert tone="info" title="Filtré par projet">
          Seuls les fichiers de ce projet sont listés, et les nouveaux imports y sont ajoutés.{" "}
          {/* A full load on purpose: the project filter is read from the URL when the page loads. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/media-library" className="font-medium text-accent underline-offset-4 hover:underline">
            Afficher tous les fichiers
          </a>
        </Alert>
      ) : null}

      <section aria-labelledby="upload-heading" className="flex flex-col gap-4">
        <h2 id="upload-heading" className="text-base font-semibold text-fg">
          Importer
        </h2>
        <PendingUploads
          api={api}
          items={pendingItems}
          status={pending.status}
          complete={pending.complete}
          error={pending.error}
          onReload={() => void pending.reload()}
          onResume={(media, file, checksum) => {
            queue.addResumed(file, { media, checksum });
            pending.remove(media.id);
          }}
          onDiscarded={(id) => {
            pending.remove(id);
            remove(id);
          }}
        />
        <UploadDropzone onFiles={(files) => queue.add(files, projectId)} />
        <UploadQueueList
          items={uploads}
          onPause={(id) => queue.pause(id)}
          onResume={(id) => queue.resume(id)}
          onCancel={(id) => void queue.cancel(id)}
          onClearFinished={() => queue.clearFinished()}
        />
      </section>

      <section aria-labelledby="library-heading" className="flex flex-col gap-4">
        <h2 id="library-heading" tabIndex={-1} className="text-base font-semibold text-fg outline-none">
          Tes fichiers
        </h2>
        <LibraryToolbar query={query} onChange={update} />

        {list.status === "loading" ? (
          <div role="status" aria-live="polite" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <span className="sr-only">Chargement de tes fichiers…</span>
            {Array.from({ length: 8 }, (_, index) => (
              <Skeleton key={index} className="aspect-square" />
            ))}
          </div>
        ) : list.status === "error" ? (
          <Alert tone="danger" title="Tes fichiers n'ont pas pu être chargés.">
            <p>{describeMediaError(list.error).message}</p>
            <Button className="mt-3" variant="secondary" onClick={() => void list.reload()}>
              <Icon name="retry" size={16} />
              Réessayer
            </Button>
          </Alert>
        ) : (
          <>
            <p role="status" aria-live="polite" className="sr-only" data-testid="library-results">
              {visible.length === 0
                ? filtered
                  ? "Aucun fichier ne correspond."
                  : ""
                : `${visible.length}${list.nextCursor ? " ou plus" : ""} fichiers affichés.`}
            </p>
            {visible.length === 0 && !filtered ? (
              <p className="rounded-lg border border-dashed border-line px-4 py-10 text-center text-sm text-fg-muted">
                {projectId
                  ? "Aucun fichier dans ce projet pour l'instant. Importe une photo, une vidéo ou un son pour en ajouter."
                  : "Aucun fichier pour l'instant. Importe une photo, une vidéo ou un son pour commencer ta bibliothèque."}
              </p>
            ) : visible.length === 0 ? (
              <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line px-4 py-10 text-center">
                <p className="text-sm text-fg-muted">
                  {noResultsMessage(query.q.trim(), Boolean(query.kind || query.status))}
                </p>
                <Button variant="secondary" onClick={() => update({ q: "", kind: null, status: null })}>
                  Effacer la recherche et les filtres
                </Button>
              </div>
            ) : (
              <MediaGrid api={api} items={visible} onOpen={open} />
            )}
            {list.error && list.status === "ready" ? (
              <Alert tone="danger" title="La suite des fichiers n'a pas pu être chargée.">
                {describeMediaError(list.error).message}
              </Alert>
            ) : null}
            {list.nextCursor ? (
              <Button
                variant="secondary"
                className="self-center"
                aria-disabled={list.loadingMore || undefined}
                onClick={() => void list.loadMore()}
              >
                {list.loadingMore ? "Chargement…" : "Afficher plus de fichiers"}
              </Button>
            ) : null}
          </>
        )}
      </section>

      {selected ? (
        <MediaDetailPanel
          api={api}
          media={selected}
          onClose={close}
          onChanged={upsert}
          onDeleted={(id) => {
            remove(id);
            close();
          }}
        />
      ) : null}
    </div>
  );
}
