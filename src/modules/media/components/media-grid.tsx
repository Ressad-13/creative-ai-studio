"use client";

import { Icon, type IconName } from "@/components/ui/icon";
import { Pill } from "@/components/ui/pill";
import { mediaKind } from "@/services/media/content-types";
import type { MediaApi } from "@/services/media/media-api";
import type { Media } from "@/types/media";
import { formatBytes } from "../format";
import { mediaStatusLabels, mediaStatusTones } from "../status";
import { useThumbnail } from "../use-thumbnail";

const kindIcons: Record<ReturnType<typeof mediaKind>, IconName> = {
  image: "photo",
  video: "video",
  audio: "audio",
  other: "library",
};

interface MediaGridProps {
  api: MediaApi;
  items: Media[];
  onOpen: (media: Media, trigger: HTMLElement) => void;
}

export function MediaGrid({ api, items, onOpen }: MediaGridProps) {
  return (
    <ul aria-label="Fichiers" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {items.map((media) => (
        <li key={media.id}>
          <MediaCard api={api} media={media} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  );
}

export function MediaThumbnail({ api, media, className }: { api: MediaApi; media: Media; className?: string }) {
  const url = useThumbnail(api, media);
  if (url) {
    // A blob: URL of a server-made JPEG; next/image cannot optimize it.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" className={`h-full w-full object-cover ${className ?? ""}`} />;
  }
  return (
    <span className={`flex h-full w-full flex-col items-center justify-center gap-1 text-fg-subtle ${className ?? ""}`} data-testid="thumbnail-placeholder">
      <Icon name={kindIcons[mediaKind(media.content_type)]} size={32} />
      {media.preview.status === "unavailable" ? <span className="text-xs">Pas d&apos;aperçu</span> : null}
    </span>
  );
}

function MediaCard({ api, media, onOpen }: { api: MediaApi; media: Media; onOpen: MediaGridProps["onOpen"] }) {
  return (
    <button
      type="button"
      onClick={(event) => onOpen(media, event.currentTarget)}
      aria-label={`${media.filename}, ${mediaStatusLabels[media.status]}, ${formatBytes(media.size_bytes)}`}
      className="group flex w-full flex-col overflow-hidden rounded-lg border border-line bg-surface text-left transition-colors hover:border-line-strong"
    >
      <span className="relative block aspect-square w-full overflow-hidden bg-surface-raised">
        <MediaThumbnail api={api} media={media} />
      </span>
      <span className="flex min-h-11 flex-col gap-1.5 px-3 py-2.5">
        <span className="truncate text-sm font-medium text-fg">{media.filename}</span>
        <span className="flex items-center justify-between gap-2 text-xs text-fg-muted">
          <span>{formatBytes(media.size_bytes)}</span>
          <Pill tone={mediaStatusTones[media.status]}>{mediaStatusLabels[media.status]}</Pill>
        </span>
      </span>
    </button>
  );
}
