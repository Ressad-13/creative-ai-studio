"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { SessionManager } from "@/services/auth/session-manager";
import { describeMediaError } from "@/services/media/errors";
import { mediaApiFor } from "@/services/media/session-media-api";
import type { QueueItem } from "@/services/media/upload-queue";
import type { Media } from "@/types/media";
import { statusFilters, type StatusFilter } from "../status";
import { useMediaList } from "../use-media-list";
import { usePendingUploads } from "../use-pending-uploads";
import { useUploadQueue } from "../use-upload-queue";
import { MediaDetailPanel } from "./media-detail-panel";
import { MediaGrid } from "./media-grid";
import { PendingUploads } from "./pending-uploads";
import { Icon } from "@/components/ui/icon";
import { UploadDropzone } from "./upload-dropzone";
import { UploadQueueList } from "./upload-queue-list";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Optional ?project_id= filter (read in the browser, so the page stays prerendered). */
function useProjectIdParam(): { projectId: string | null; ready: boolean } {
  const [state, setState] = useState<{ projectId: string | null; ready: boolean }>({ projectId: null, ready: false });
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("project_id");
    // The URL is only readable after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState({ projectId: value && UUID.test(value) ? value.toLowerCase() : null, ready: true });
  }, []);
  return state;
}

export function MediaLibrary({ manager }: { manager: SessionManager }) {
  const api = useMemo(() => mediaApiFor(manager), [manager]);
  const { projectId, ready } = useProjectIdParam();
  const list = useMediaList(api, projectId, ready);
  const [filter, setFilter] = useState<StatusFilter>("all");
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

  const visible = filter === "all" ? list.items : list.items.filter((item) => item.status === filter);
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
        <Alert tone="info" title="Filtered by project">
          Only files of this project are listed, and new uploads are added to it.{" "}
          {/* A full load on purpose: the project filter is read from the URL when the page loads. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/media-library" className="font-medium text-accent underline-offset-4 hover:underline">
            Show all files
          </a>
        </Alert>
      ) : null}

      <section aria-labelledby="upload-heading" className="flex flex-col gap-4">
        <h2 id="upload-heading" className="text-base font-semibold text-fg">
          Upload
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
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 id="library-heading" tabIndex={-1} className="text-base font-semibold text-fg outline-none">
            Your files
          </h2>
          <div role="group" aria-label="Filter by status" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
            {statusFilters.map((option) => (
              <Button
                key={option.value}
                size="md"
                variant={filter === option.value ? "primary" : "secondary"}
                aria-pressed={filter === option.value}
                onClick={() => setFilter(option.value)}
                className="shrink-0"
              >
                {option.label}
              </Button>
            ))}
          </div>
        </div>

        {list.status === "loading" ? (
          <div role="status" aria-live="polite" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <span className="sr-only">Loading your files…</span>
            {Array.from({ length: 8 }, (_, index) => (
              <Skeleton key={index} className="aspect-square" />
            ))}
          </div>
        ) : list.status === "error" ? (
          <Alert tone="danger" title="Your files could not be loaded.">
            <p>{describeMediaError(list.error).message}</p>
            <Button className="mt-3" variant="secondary" onClick={() => void list.reload()}>
              <Icon name="retry" size={16} />
              Try again
            </Button>
          </Alert>
        ) : (
          <>
            {list.items.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line px-4 py-10 text-center text-sm text-fg-muted">
                No files yet. Upload a photo, a video or an audio file to start your library.
              </p>
            ) : visible.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line px-4 py-10 text-center text-sm text-fg-muted">
                No loaded file has this status{list.nextCursor ? ": load more files to search further." : "."}
              </p>
            ) : (
              <MediaGrid api={api} items={visible} onOpen={open} />
            )}
            {filter !== "all" && list.items.length > 0 ? (
              <p className="text-xs text-fg-subtle">
                The filter applies to the {list.items.length} files loaded so far.
              </p>
            ) : null}
            {list.error && list.status === "ready" ? (
              <Alert tone="danger" title="More files could not be loaded.">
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
                {list.loadingMore ? "Loading…" : "Load more files"}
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
