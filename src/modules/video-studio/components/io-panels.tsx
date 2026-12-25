"use client";

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import { defaultChunkTransport } from "@/services/media/chunk-transport";
import { describeMediaError } from "@/services/media/errors";
import type { MediaApi } from "@/services/media/media-api";
import { createMediaUpload, type UploadSnapshot } from "@/services/media/upload";
import { EXPORT_PRESETS, ExportError, exportFileName, exportSupport, exportTimeline, type ExportProgress } from "../export";
import { cuesOf, formatSrt, formatVtt, importBatches, parseSubtitles, type ImportItem } from "../model/subtitles";
import { formatTimecode, timelineDuration, type MediaDurations, type TimelineState } from "../model/timeline";

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// --- Subtitles -----------------------------------------------------------------

export function SubtitlesPanel({
  timeline,
  projectName,
  disabled,
  newId,
  onImport,
}: {
  timeline: TimelineState;
  projectName: string;
  disabled: boolean;
  newId: () => string;
  /** Sends the batches (the first one replacing when asked); resolves to the number sent. */
  onImport: (batches: ImportItem[][], replace: boolean) => number;
}) {
  const [replace, setReplace] = useState(false);
  const [result, setResult] = useState<{ tone: "success" | "warning" | "danger"; title: string; text?: string } | null>(null);
  const cues = cuesOf(timeline.texts);
  const base = projectName.replace(/[\\/:*?"<>|]+/g, " ").trim() || "subtitles";

  const onFile = async (file: File) => {
    setResult(null);
    let source: string;
    try {
      source = await file.text();
    } catch {
      setResult({ tone: "danger", title: "Le fichier n'a pas pu être lu" });
      return;
    }
    const parsed = parseSubtitles(source);
    if (parsed.cues.length === 0) {
      setResult({ tone: "danger", title: "Aucun sous-titre trouvé", text: `Ce fichier ne ressemble pas à un SRT ou un WebVTT${parsed.warnings[0] ? ` (ligne ${parsed.warnings[0].line} : ${parsed.warnings[0].message})` : ""}.` });
      return;
    }
    const batches = importBatches(parsed.cues, newId);
    const sent = onImport(batches, replace);
    if (sent === 0) {
      setResult({ tone: "danger", title: "Les sous-titres n'ont pas pu être ajoutés", text: "La timeline contient peut-être trop de textes (2000 au maximum)." });
      return;
    }
    const skipped = parsed.warnings.length;
    setResult({
      tone: skipped ? "warning" : "success",
      title: `${parsed.cues.length} sous-titre${parsed.cues.length === 1 ? "" : "s"} importé${parsed.cues.length === 1 ? "" : "s"} depuis ${parsed.format === "vtt" ? "WebVTT" : "SRT"}`,
      text: `${skipped ? `${skipped} bloc${skipped === 1 ? " a été ignoré" : "s ont été ignorés"} (ligne ${parsed.warnings[0].line} : ${parsed.warnings[0].message}). ` : ""}${
        batches.length > 1 ? `Envoyé en ${batches.length} étapes (annuler en retire une à la fois).` : "Annuler les retire en une fois."
      }`,
    });
  };

  return (
    <div className="flex flex-col gap-3" data-testid="subtitles-panel">
      <p className="text-sm text-fg-muted">
        {cues.length} sous-titre{cues.length === 1 ? "" : "s"} sur la timeline.
      </p>
      <label className={buttonClasses({ variant: "secondary" }, "cursor-pointer self-start focus-within:outline-2 focus-within:outline-[var(--focus-ring)]")}>
        <Icon name="upload" size={18} />
        Importer un SRT ou un WebVTT
        <input
          type="file"
          accept=".srt,.vtt,text/vtt,application/x-subrip,text/plain"
          className="sr-only"
          disabled={disabled}
          data-testid="subtitles-file"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void onFile(file);
          }}
        />
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm text-fg">
        <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={replace} onChange={(event) => setReplace(event.currentTarget.checked)} />
        Remplacer les sous-titres actuels
      </label>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={cues.length === 0} onClick={() => download(new Blob([formatSrt(cues)], { type: "application/x-subrip" }), `${base}.srt`)}>
          <Icon name="download" size={18} />
          Exporter en SRT
        </Button>
        <Button variant="secondary" disabled={cues.length === 0} onClick={() => download(new Blob([formatVtt(cues)], { type: "text/vtt" }), `${base}.vtt`)}>
          <Icon name="download" size={18} />
          Exporter en WebVTT
        </Button>
      </div>
      {result && (
        <Alert tone={result.tone} title={result.title}>
          {result.text}
        </Alert>
      )}
    </div>
  );
}

// --- Export ----------------------------------------------------------------------

type ExportState =
  | { status: "idle" }
  | { status: "running"; progress: ExportProgress }
  | { status: "done"; blob: Blob; filename: string; mimeType: string; durationMs: number }
  | { status: "error"; message: string };

export function ExportPanel({
  timeline,
  durations,
  projectId,
  projectName,
  api,
  urlFor,
  problemFor,
  onBusy,
}: {
  timeline: TimelineState;
  durations: MediaDurations;
  projectId: string;
  projectName: string;
  api: MediaApi;
  urlFor: (mediaId: string) => Promise<string | null>;
  problemFor: (mediaId: string) => boolean;
  /** Called with true while exporting (the editor pauses its preview). */
  onBusy: (busy: boolean) => void;
}) {
  const [preset, setPreset] = useState(EXPORT_PRESETS[0].id);
  const [state, setState] = useState<ExportState>({ status: "idle" });
  const [upload, setUpload] = useState<UploadSnapshot | null>(null);
  const controller = useRef<AbortController | null>(null);
  const [support] = useState(() => exportSupport());
  useEffect(() => () => controller.current?.abort(), []);

  const totalMs = timelineDuration(timeline, durations);
  const problems = [...new Set(timeline.clips.map((clip) => clip.mediaId))].filter(problemFor).length;

  const start = async () => {
    const settings = EXPORT_PRESETS.find((item) => item.id === preset)!.settings;
    const abort = new AbortController();
    controller.current = abort;
    setUpload(null);
    setState({ status: "running", progress: { phase: "preparing", doneMs: 0, totalMs: totalMs ?? 0, waiting: true } });
    onBusy(true);
    try {
      const result = await exportTimeline({
        timeline,
        durations,
        urlFor,
        problemFor,
        settings,
        signal: abort.signal,
        onProgress: (progress) => setState({ status: "running", progress }),
      });
      setState({ status: "done", blob: result.blob, filename: exportFileName(projectName, result.extension), mimeType: result.mimeType, durationMs: result.durationMs });
    } catch (error) {
      const message =
        error instanceof ExportError
          ? error.code === "aborted"
            ? "Export annulé."
            : error.message
          : "Le navigateur n'a pas pu enregistrer l'export. Essaie une résolution plus basse ou un autre navigateur.";
      setState({ status: "error", message });
    } finally {
      controller.current = null;
      onBusy(false);
    }
  };

  const saveToLibrary = async (blob: Blob, filename: string) => {
    const file = new File([blob], filename, { type: blob.type });
    const job = createMediaUpload(file, { api, transport: defaultChunkTransport(), projectId });
    const unsubscribe = job.subscribe(() => setUpload(job.getSnapshot()));
    setUpload(job.getSnapshot());
    try {
      await job.start();
    } finally {
      unsubscribe();
      setUpload(job.getSnapshot());
    }
  };

  if (!support) {
    return (
      <Alert tone="warning" title="L'export n'est pas disponible dans ce navigateur">
        L&apos;export enregistre la timeline avec MediaRecorder depuis un canvas, ce que ce navigateur ne propose pas. Utilise un Chrome, Edge, Firefox ou Safari récent.
      </Alert>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="export-panel">
      <p className="text-xs text-fg-subtle">
        L&apos;export est calculé et encodé par ton navigateur, jamais sur le serveur, en temps réel : il dure autant que la vidéo
        {totalMs ? ` (${formatTimecode(totalMs)})` : ""}. Garde cet onglet ouvert et visible. Format : {support.extension === "mp4" ? "MP4 (H.264)" : "WebM (VP9 ou VP8, Opus)"}, choisi par
        le navigateur ; les images par seconde peuvent varier.
      </p>
      {totalMs === null && (
        <Alert tone="warning" title="La durée d'un clip est encore inconnue">
          Attends que tous les clips soient chargés dans l&apos;aperçu, ou retire ceux que ce navigateur ne sait pas lire.
        </Alert>
      )}
      {problems > 0 && (
        <Alert tone="warning" title="Certains clips ne peuvent pas être lus ici">
          {problems} fichier{problems === 1 ? "" : "s"} ne peu{problems === 1 ? "t" : "vent"} pas être décodé{problems === 1 ? "" : "s"} par ce navigateur et ser{problems === 1 ? "a" : "ont"} exporté{problems === 1 ? "" : "s"} en noir et en silence.
        </Alert>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="export-preset" className="text-sm font-medium text-fg">
          Résolution
        </label>
        <Select id="export-preset" value={preset} disabled={state.status === "running"} onChange={(event) => setPreset(event.currentTarget.value)}>
          {EXPORT_PRESETS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </Select>
      </div>
      {state.status === "running" ? (
        <div className="flex flex-col gap-2" role="status" aria-live="polite">
          <Progress
            label={state.progress.phase === "preparing" ? "Préparation des clips…" : state.progress.phase === "finishing" ? "Finalisation du fichier…" : state.progress.waiting ? "En attente du chargement d'un clip…" : "Enregistrement…"}
            value={state.progress.totalMs ? Math.round((state.progress.doneMs / state.progress.totalMs) * 100) : 0}
            showValue
          />
          <Button variant="secondary" className="self-start" onClick={() => controller.current?.abort()}>
            Annuler l&apos;export
          </Button>
        </div>
      ) : (
        <Button variant="primary" className="self-start" disabled={totalMs === null || totalMs <= 0} data-testid="export-start" onClick={() => void start()}>
          <Icon name="export" size={18} />
          Exporter la vidéo
        </Button>
      )}
      {state.status === "error" && (
        <Alert tone="danger" title="L'export a échoué">
          {state.message}
        </Alert>
      )}
      {state.status === "done" && (
        <div className="flex flex-col gap-2" data-testid="export-done">
          <Alert tone="success" title="Export prêt">
            {state.filename} · {(state.blob.size / 1_000_000).toFixed(1)} MB · {state.mimeType}
          </Alert>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => download(state.blob, state.filename)}>
              <Icon name="download" size={18} />
              Télécharger
            </Button>
            <Button
              variant="secondary"
              disabled={upload !== null && !["failed", "cancelled"].includes(upload.phase)}
              data-testid="export-save"
              onClick={() => void saveToLibrary(state.blob, state.filename)}
            >
              <Icon name="upload" size={18} />
              Enregistrer dans la bibliothèque
            </Button>
          </div>
          {upload && (
            <p role="status" aria-live="polite" className="text-sm text-fg-muted" data-testid="export-upload-status">
              {upload.phase === "done"
                ? "Enregistrée dans ta bibliothèque comme nouvelle vidéo (les originaux ne changent pas)."
                : upload.phase === "failed"
                  ? `Non enregistré : ${upload.error?.message ?? describeMediaError(null).message}`
                  : `Enregistrement… ${upload.size ? Math.round((upload.sentBytes / upload.size) * 100) : 0} %`}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
