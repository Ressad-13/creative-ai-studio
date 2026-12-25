"use client";

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { defaultChunkTransport } from "@/services/media/chunk-transport";
import type { MediaApi } from "@/services/media/media-api";
import { createMediaUpload, type MediaUpload, type UploadSnapshot } from "@/services/media/upload";
import { renderExportBlob, type DecodedImage } from "../canvas-renderer";
import { computeRenderGeometry } from "../model/geometry";
import { clampQuality, DEFAULT_EXPORT, EXPORT_FORMATS, exportFilename, exportSize, QUALITY_RANGE, type ExportFormat } from "../model/export";
import type { PhotoEditState } from "../model/state";
import { Slider } from "../tools/slider";

interface ExportDialogProps {
  open: boolean;
  onClose: () => void;
  api: MediaApi;
  projectId: string;
  projectName: string;
  decoded: DecodedImage;
  state: PhotoEditState;
}

type Status =
  | { kind: "idle" }
  | { kind: "rendering"; target: "download" | "library" }
  | { kind: "downloaded"; filename: string; size: number }
  | { kind: "uploading"; snapshot: UploadSnapshot }
  | { kind: "saved"; filename: string }
  | { kind: "error"; message: string };

const uploadLabels: Partial<Record<UploadSnapshot["phase"], string>> = {
  queued: "Préparation de l'envoi…",
  hashing: "Préparation de l'envoi…",
  creating: "Création du média…",
  uploading: "Envoi…",
  retrying: "Connexion perdue, nouvel essai…",
  completing: "Fin de l'envoi…",
  processing: "La bibliothèque traite l'image…",
};

function formatBytes(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} kB`;
}

/**
 * Export: renders the edited photo at full resolution in the browser, then
 * downloads it and/or saves it to the media library as a NEW media (the
 * media upload service, attached to the project). The original is never
 * modified.
 */
export function ExportDialog({ open, onClose, api, projectId, projectName, decoded, state }: ExportDialogProps) {
  const [format, setFormat] = useState<ExportFormat>(DEFAULT_EXPORT.format);
  const [quality, setQuality] = useState(DEFAULT_EXPORT.quality);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const upload = useRef<MediaUpload | null>(null);
  const geometry = computeRenderGeometry(state, decoded.width, decoded.height);
  const size = exportSize(geometry.width, geometry.height);
  const filename = exportFilename(projectName, format);
  const busy = status.kind === "rendering" || status.kind === "uploading";

  useEffect(
    () => () => {
      void upload.current?.cancel();
    },
    [],
  );

  const render = () => renderExportBlob(decoded, state, { format, quality: clampQuality(quality), maxEdge: size.maxEdge });

  const download = async () => {
    setStatus({ kind: "rendering", target: "download" });
    try {
      const blob = await render();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setStatus({ kind: "downloaded", filename, size: blob.size });
    } catch (error) {
      setStatus({ kind: "error", message: error instanceof Error ? error.message : "L'export a échoué." });
    }
  };

  const save = async () => {
    setStatus({ kind: "rendering", target: "library" });
    let blob: Blob;
    try {
      blob = await render();
    } catch (error) {
      setStatus({ kind: "error", message: error instanceof Error ? error.message : "L'export a échoué." });
      return;
    }
    const file = new File([blob], filename, { type: format });
    const task = createMediaUpload(file, { api, transport: defaultChunkTransport(), projectId });
    upload.current = task;
    const unsubscribe = task.subscribe(() => {
      const snapshot = task.getSnapshot();
      if (snapshot.phase === "done") setStatus({ kind: "saved", filename });
      else if (snapshot.phase === "failed") setStatus({ kind: "error", message: snapshot.error?.message ?? "L'envoi a échoué." });
      else if (snapshot.phase !== "cancelled") setStatus({ kind: "uploading", snapshot });
    });
    setStatus({ kind: "uploading", snapshot: task.getSnapshot() });
    try {
      await task.start();
    } finally {
      unsubscribe();
      if (upload.current === task) upload.current = null;
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="Exporter la photo"
      description="Rendu en pleine résolution dans ton navigateur. La photo d'origine reste intacte."
    >
      <div className="flex flex-col gap-4" data-testid="export-dialog">
        <SegmentedControl label="Format" value={format} onValueChange={setFormat} options={EXPORT_FORMATS.map(({ value, label }) => ({ value, label }))} className="self-start" />
        {format === "image/jpeg" && (
          <Slider
            label="Qualité"
            value={quality}
            min={QUALITY_RANGE.min}
            max={QUALITY_RANGE.max}
            step={QUALITY_RANGE.step}
            defaultValue={DEFAULT_EXPORT.quality}
            disabled={busy}
            format={(value) => `${Math.round(value * 100)} %`}
            onInput={setQuality}
            onCommit={() => undefined}
          />
        )}
        <p className="text-sm text-fg-muted" data-testid="export-size">
          {size.width} × {size.height} px · {filename}
        </p>
        {size.reduced && (
          <Alert tone="warning" title="Réduite pour ce navigateur">
            La taille d&apos;origine dépasse la plus grande image que ce navigateur sait calculer ({Math.round(geometry.width)} × {Math.round(geometry.height)} px) : l&apos;export
            est donc réduit.
          </Alert>
        )}
        <div role="status" aria-live="polite" className="text-sm" data-testid="export-status">
          {status.kind === "rendering" && <span className="text-fg-muted">Rendu en pleine résolution…</span>}
          {status.kind === "uploading" && <span className="text-fg-muted">{uploadLabels[status.snapshot.phase] ?? "Enregistrement…"}</span>}
          {status.kind === "downloaded" && (
            <span className="text-fg">
              {status.filename} téléchargée ({formatBytes(status.size)}).
            </span>
          )}
          {status.kind === "saved" && <span className="text-fg">Enregistrée dans ta bibliothèque sous {status.filename}. L&apos;original ne change pas.</span>}
        </div>
        {status.kind === "error" && (
          <Alert tone="danger" title="L'export n'est pas allé au bout">
            {status.message}
          </Alert>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Fermer
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => void save()}>
            Enregistrer dans la bibliothèque
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void download()}>
            Télécharger
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
