"use client";

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pill } from "@/components/ui/pill";
import { describeMediaError, errorCode } from "@/services/media/errors";
import type { MediaApi } from "@/services/media/media-api";
import { downloadMedia } from "@/services/media/media-files";
import type { Media } from "@/types/media";
import { formatBytes, formatDate, formatDuration } from "../format";
import { previewUnavailableMessage } from "../preview";
import { mediaStatusLabels, mediaStatusTones } from "../status";
import { MediaThumbnail } from "./media-grid";

interface MediaDetailPanelProps {
  api: MediaApi;
  media: Media;
  onClose: () => void;
  onChanged: (media: Media) => void;
  onDeleted: (id: string) => void;
}

/**
 * Details of one media in a modal dialog (native <dialog>: focus is moved
 * into it and trapped, Escape closes it; the caller returns focus to the card).
 */
export function MediaDetailPanel({ api, media, onClose, onChanged, onDeleted }: MediaDetailPanelProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState<"download" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wasConfirming = useRef(false);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  useEffect(() => {
    // Button does not forward refs, so the targets are found by id.
    if (confirming) document.getElementById("media-delete-confirm")?.focus();
    else if (wasConfirming.current) document.getElementById("media-delete")?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  const downloadable = media.status === "ready" || media.status === "processing";
  const duration = formatDuration(media.duration_ms);

  async function download() {
    setPending("download");
    setError(null);
    try {
      await downloadMedia(api, media.id);
    } catch (cause) {
      setError(describeMediaError(cause).message);
    } finally {
      setPending(null);
    }
  }

  async function remove() {
    setPending("delete");
    setError(null);
    try {
      await api.remove(media.id, media.version);
      onDeleted(media.id);
    } catch (cause) {
      const code = errorCode(cause);
      if (code === "not_found") {
        onDeleted(media.id); // Already gone.
        return;
      }
      if (code === "version_conflict") {
        try {
          onChanged(await api.get(media.id));
        } catch {
          // Keep the current details.
        }
      }
      setError(describeMediaError(cause).message);
      setConfirming(false);
      setPending(null);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="media-detail-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) onClose(); // Backdrop click.
      }}
      className="m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-y-auto rounded-t-xl border border-line bg-surface p-0 text-fg backdrop:bg-black/60 sm:m-auto sm:max-w-lg sm:rounded-xl"
    >
      <div className="flex flex-col gap-4 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 id="media-detail-title" className="min-w-0 text-lg font-semibold break-words text-fg">
            {media.filename}
          </h2>
          <Button variant="ghost" size="icon" aria-label="Fermer les détails" onClick={onClose}>
            <Icon name="close" size={20} />
          </Button>
        </div>

        <div className="aspect-video overflow-hidden rounded-lg bg-surface-raised">
          <MediaThumbnail api={api} media={media} className="object-contain" />
        </div>

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-fg-subtle">État</dt>
          <dd>
            <Pill tone={mediaStatusTones[media.status]}>{mediaStatusLabels[media.status]}</Pill>
          </dd>
          <dt className="text-fg-subtle">Type</dt>
          <dd className="text-fg">{media.content_type}</dd>
          <dt className="text-fg-subtle">Taille</dt>
          <dd className="text-fg">
            {formatBytes(media.size_bytes)} ({media.size_bytes.toLocaleString("fr")} octets)
          </dd>
          {media.width !== null && media.height !== null ? (
            <>
              <dt className="text-fg-subtle">Dimensions</dt>
              <dd className="text-fg">
                {media.width} × {media.height} px
              </dd>
            </>
          ) : null}
          {duration ? (
            <>
              <dt className="text-fg-subtle">Durée</dt>
              <dd className="text-fg">{duration}</dd>
            </>
          ) : null}
          <dt className="text-fg-subtle">Ajouté</dt>
          <dd className="text-fg">{formatDate(media.created_at)}</dd>
          {media.status === "pending_upload" ? (
            <>
              <dt className="text-fg-subtle">Reçu</dt>
              <dd className="text-fg">
                {formatBytes(media.received_bytes)} of {formatBytes(media.size_bytes)}
              </dd>
            </>
          ) : null}
          <dt className="text-fg-subtle">SHA-256</dt>
          <dd className="font-mono text-xs break-all text-fg-muted">{media.checksum_sha256}</dd>
        </dl>

        {media.status === "pending_upload" ? (
          <p className="text-xs text-fg-muted">
            Cet envoi n&apos;est pas allé au bout. Supprime-le et renvoie le fichier.
          </p>
        ) : null}
        {previewUnavailableMessage(media) ? (
          <p className="text-xs text-fg-muted" data-testid="preview-unavailable">
            {previewUnavailableMessage(media)}
          </p>
        ) : null}
        {media.status === "processing" && media.preview.status === "pending" ? (
          <p className="text-xs text-fg-muted">La miniature est en cours de création. Le fichier d&apos;origine peut déjà être téléchargé.</p>
        ) : null}

        {error ? <Alert tone="danger">{error}</Alert> : null}

        {confirming ? (
          <div role="group" aria-labelledby="delete-confirm-text" className="flex flex-col gap-3 rounded-lg border border-danger/40 bg-danger/10 p-3">
            <p id="delete-confirm-text" className="text-sm text-fg">
              Supprimer définitivement « {media.filename} » ? Le fichier et sa miniature sont effacés du serveur.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                id="media-delete-confirm"
                variant="danger"
                aria-disabled={pending === "delete" || undefined}
                onClick={() => pending === null && void remove()}
              >
                <Icon name="trash" size={18} />
                {pending === "delete" ? "Suppression…" : "Supprimer définitivement"}
              </Button>
              <Button variant="secondary" onClick={() => setConfirming(false)}>
                Garder le fichier
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              variant="primary"
              disabled={!downloadable}
              aria-disabled={pending === "download" || undefined}
              onClick={() => pending === null && void download()}
            >
              <Icon name="download" size={18} />
              {pending === "download" ? "Préparation…" : "Télécharger"}
            </Button>
            <Button id="media-delete" variant="dangerOutline" onClick={() => setConfirming(true)}>
              <Icon name="trash" size={18} />
              Supprimer
            </Button>
          </div>
        )}
      </div>
    </dialog>
  );
}
