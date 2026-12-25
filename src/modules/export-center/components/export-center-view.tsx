"use client";

import { useEffect, useId, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { PageContainer, PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useSession } from "@/hooks/use-session";
import { SessionGate } from "@/modules/projects/components/session-gate";
import { exportSupport } from "@/modules/video-studio/export";
import { mediaApiFor } from "@/services/media/session-media-api";
import type { MediaApi } from "@/services/media/media-api";
import type { ProjectsService } from "@/services/projects/projects-api";
import type { Media } from "@/types/media";
import type { Project } from "@/types/projects";
import { ExportQueue, type ExportJob } from "../model/queue";
import {
  checkSettings,
  CUSTOM_PRESETS_KEY,
  describeSettings,
  IMAGE_FORMATS,
  MAX_CUSTOM_PRESETS,
  parseCustomPresets,
  presetsOf,
  serializeCustomPresets,
  VIDEO_FPS,
  type ExportKind,
  type ExportPreset,
  type ImageFormat,
} from "../model/presets";
import { runAudioMedia, runImageMedia, runPhotoProject, runVideoProject, saveToLibrary } from "../runners";

export const EXPORT_CENTER_PATH = "/export-center";

/** /export-center: export projects and library files with presets, in a queue. */
export function ExportCenterView() {
  return (
    <PageContainer>
      <PageHeader
        eyebrow="Gérer"
        title="Exporter"
        description="Exporte photos, vidéos et sons avec des préréglages, l'un après l'autre. Tout est calculé sur cet appareil ; les résultats se téléchargent sur ton téléphone et peuvent être enregistrés dans ta bibliothèque."
      />
      <SessionGate returnPath={EXPORT_CENTER_PATH}>{(service) => <ExportCenter service={service} />}</SessionGate>
    </PageContainer>
  );
}

type SourceKind = "photo-project" | "video-project" | "image-file" | "audio-file";

const SOURCE_KINDS: readonly { id: SourceKind; label: string; exportKind: ExportKind }[] = [
  { id: "photo-project", label: "Projets photo (avec retouches)", exportKind: "image" },
  { id: "video-project", label: "Projets vidéo", exportKind: "video" },
  { id: "image-file", label: "Images de la bibliothèque", exportKind: "image" },
  { id: "audio-file", label: "Sons de la bibliothèque", exportKind: "audio" },
];

interface SourceItem {
  id: string;
  title: string;
  /** Project the result is saved into (the project itself, or the media's project). */
  projectId: string | null;
  project?: Project;
  media?: Media;
}

function readCustomPresets(): ExportPreset[] {
  try {
    return parseCustomPresets(window.localStorage.getItem(CUSTOM_PRESETS_KEY));
  } catch {
    return [];
  }
}

function ExportCenter({ service }: { service: ProjectsService }) {
  const { manager } = useSession();
  const api = useMemo(() => (manager ? mediaApiFor(manager) : null), [manager]);
  if (!api) return null;
  return <ExportCenterBody service={service} api={api} />;
}

function ExportCenterBody({ service, api }: { service: ProjectsService; api: MediaApi }) {
  const [saveResults, setSaveResults] = useState(false);
  const [queue] = useState(
    () =>
      new ExportQueue(async (job, result, context) => {
        const target = saveTargets.get(job.id);
        if (target === undefined) return undefined;
        return saveToLibrary(api, result, target, context);
      }),
  );
  const jobs = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);
  const [sourceKind, setSourceKind] = useState<SourceKind>("photo-project");
  const [items, setItems] = useState<{ status: "loading" } | { status: "error"; message: string } | { status: "ready"; items: SourceItem[] }>({ status: "loading" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [custom, setCustom] = useState<ExportPreset[]>([]);
  const exportKind = SOURCE_KINDS.find((entry) => entry.id === sourceKind)!.exportKind;
  const presets = presetsOf(exportKind, custom);
  const [presetId, setPresetId] = useState(presets[0].id);
  const preset = presets.find((entry) => entry.id === presetId) ?? presets[0];
  const videoSupported = useMemo(() => (typeof window === "undefined" ? true : exportSupport() !== null), []);
  const selectId = useId();

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setCustom(readCustomPresets()), []);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setItems({ status: "loading" });
    setSelected(new Set());
    (async () => {
      try {
        if (sourceKind === "photo-project" || sourceKind === "video-project") {
          const page = await service.listProjects({ signal: controller.signal, limit: 100 });
          const kinds = sourceKind === "photo-project" ? ["photo"] : ["video", "mixed"];
          const list = page.items.filter((project) => kinds.includes(project.kind) && project.deleted_at === null);
          setItems({ status: "ready", items: list.map((project) => ({ id: project.id, title: project.name, projectId: project.id, project })) });
        } else {
          const kind = sourceKind === "image-file" ? "image" : "audio";
          const page = await api.list({ kind, status: "ready", limit: 100 }, controller.signal);
          const list = page.items.filter((media) => media.status === "ready" && media.content_type.toLowerCase().startsWith(`${kind}/`));
          setItems({ status: "ready", items: list.map((media) => ({ id: media.id, title: media.filename, projectId: media.project_id ?? null, media })) });
        }
      } catch {
        if (!controller.signal.aborted) setItems({ status: "error", message: "La liste n'a pas pu être chargée. Vérifie la connexion et réessaie." });
      }
    })();
    return () => controller.abort();
  }, [service, api, sourceKind]);

  // Keep a valid preset when the kind of source changes.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!presets.some((entry) => entry.id === presetId)) setPresetId(presets[0].id);
  }, [presets, presetId]);

  const addToQueue = () => {
    if (items.status !== "ready") return;
    for (const item of items.items.filter((entry) => selected.has(entry.id))) {
      const name = preset.name;
      let runner;
      if (preset.kind === "image" && item.project) runner = (context: Parameters<typeof runPhotoProject>[5]) => runPhotoProject(service, api, item.project!, preset.settings, name, context);
      else if (preset.kind === "image" && item.media) runner = (context: Parameters<typeof runImageMedia>[4]) => runImageMedia(api, item.media!, preset.settings, name, context);
      else if (preset.kind === "video" && item.project) runner = (context: Parameters<typeof runVideoProject>[5]) => runVideoProject(service, api, item.project!, preset.settings, name, context);
      else if (preset.kind === "audio" && item.media) runner = (context: Parameters<typeof runAudioMedia>[4]) => runAudioMedia(api, item.media!, preset.settings, name, context);
      if (!runner) continue;
      const id = queue.add(item.title, name, runner);
      if (saveResults) saveTargets.set(id, item.projectId);
    }
    setSelected(new Set());
  };

  const saveCustom = (next: ExportPreset[]) => {
    setCustom(next);
    try {
      window.localStorage.setItem(CUSTOM_PRESETS_KEY, serializeCustomPresets(next));
    } catch {
      /* private mode: the presets last for this visit */
    }
  };

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col gap-6" data-testid="export-center">
      <section aria-labelledby="export-source-title" className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
        <h2 id="export-source-title" className="text-base font-semibold text-fg">
          1. Quoi exporter
        </h2>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${selectId}-source`} className="text-sm font-medium text-fg">
            Source
          </label>
          <Select id={`${selectId}-source`} value={sourceKind} onChange={(event) => setSourceKind(event.currentTarget.value as SourceKind)}>
            {SOURCE_KINDS.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </Select>
        </div>
        {sourceKind === "video-project" && !videoSupported && (
          <Alert tone="warning" title="L'export vidéo n'est pas disponible dans ce navigateur">
            Exporter une vidéo enregistre la timeline avec MediaRecorder, ce que ce navigateur ne propose pas. Utilise un Chrome, Edge, Firefox ou Safari récent.
          </Alert>
        )}
        {items.status === "loading" && <p className="text-sm text-fg-muted">Chargement…</p>}
        {items.status === "error" && (
          <Alert tone="danger" title="Non chargé">
            {items.message}
          </Alert>
        )}
        {items.status === "ready" && items.items.length === 0 && <p className="rounded-md border border-dashed border-line-strong p-4 text-sm text-fg-muted">Rien de ce type pour l&apos;instant.</p>}
        {items.status === "ready" && items.items.length > 0 && (
          <>
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" size="sm" className="h-11" onClick={() => setSelected(new Set(items.items.map((entry) => entry.id)))}>
                Tout sélectionner
              </Button>
              <Button variant="ghost" size="sm" className="h-11" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>
                Effacer la sélection
              </Button>
            </div>
            <ul aria-label="Sources" className="flex max-h-80 flex-col gap-1 overflow-y-auto">
              {items.items.map((item) => (
                <li key={item.id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 hover:bg-surface-hover">
                    <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent)]" checked={selected.has(item.id)} onChange={() => toggle(item.id)} />
                    <span className="min-w-0 truncate text-sm text-fg">{item.title}</span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section aria-labelledby="export-preset-title" className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
        <h2 id="export-preset-title" className="text-base font-semibold text-fg">
          2. Préréglage
        </h2>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${selectId}-preset`} className="text-sm font-medium text-fg">
            Préréglage
          </label>
          <Select id={`${selectId}-preset`} value={preset.id} onChange={(event) => setPresetId(event.currentTarget.value)}>
            {presets.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
                {entry.builtIn ? "" : " (yours)"}
              </option>
            ))}
          </Select>
          <p className="text-xs text-fg-muted" data-testid="preset-summary">
            {describeSettings(preset)}
          </p>
        </div>
        {!preset.builtIn && (
          <Button variant="ghost" size="sm" className="h-11 self-start" onClick={() => saveCustom(custom.filter((entry) => entry.id !== preset.id))}>
            Supprimer ce préréglage
          </Button>
        )}
        <CustomPresetForm kind={exportKind} disabled={custom.length >= MAX_CUSTOM_PRESETS} onCreate={(created) => {
          saveCustom([...custom, created]);
          setPresetId(created.id);
        }} />
        <Switch checked={saveResults} onCheckedChange={setSaveResults} label="Enregistrer aussi les résultats dans la bibliothèque" description="Chaque résultat est envoyé dans ta bibliothèque, dans le projet d'où il vient." />
        <Button disabled={selected.size === 0 || (exportKind === "video" && !videoSupported)} onClick={addToQueue}>
          {selected.size === 0 ? "Sélectionne quelque chose à exporter" : `Exporter ${selected.size} élément${selected.size === 1 ? "" : "s"}`}
        </Button>
      </section>

      <QueueList jobs={jobs} queue={queue} />
    </div>
  );
}

/** Jobs → the project their result is saved into (null: no project); absent: not saved. */
const saveTargets = new Map<string, string | null>();

const KIND_NAMES: Record<ExportKind, string> = { image: "image", video: "vidéo", audio: "audio" };

function CustomPresetForm({ kind, disabled, onCreate }: { kind: ExportKind; disabled: boolean; onCreate: (preset: ExportPreset) => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [format, setFormat] = useState<ImageFormat>("image/jpeg");
  const [edge, setEdge] = useState("1600");
  const [quality, setQuality] = useState("85");
  const [width, setWidth] = useState("1920");
  const [height, setHeight] = useState("1080");
  const [fps, setFps] = useState("30");
  const [bitrate, setBitrate] = useState("8");
  const [sampleRate, setSampleRate] = useState("48000");
  const [bitDepth, setBitDepth] = useState("16");
  const [channels, setChannels] = useState("2");
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <Button variant="secondary" size="sm" className="h-11 self-start" disabled={disabled} onClick={() => setOpen(true)}>
        Nouveau préréglage
      </Button>
    );
  }

  const create = () => {
    const settings =
      kind === "image"
        ? { format, maxEdge: Number(edge) || 0, quality: Number(quality) / 100 }
        : kind === "video"
          ? { width: Number(width), height: Number(height), fps: Number(fps), videoBitsPerSecond: Math.round(Number(bitrate) * 1_000_000) }
          : { sampleRate: Number(sampleRate), bitDepth: Number(bitDepth), channels: Number(channels) };
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 60) {
      setError("Donne un nom au préréglage (60 caractères au maximum).");
      return;
    }
    const problem = checkSettings(kind, settings);
    if (problem) {
      setError(problem);
      return;
    }
    onCreate({ id: `custom-${Date.now().toString(36)}`, kind, name: trimmed, builtIn: false, settings } as ExportPreset);
    setOpen(false);
    setName("");
    setError(null);
  };

  const field = (label: string, input: ReactNode, key: string) => (
    <div className="flex flex-col gap-1.5" key={key}>
      <label htmlFor={`${id}-${key}`} className="text-sm font-medium text-fg">
        {label}
      </label>
      {input}
    </div>
  );

  return (
    <fieldset className="flex flex-col gap-3 rounded-md border border-line p-3" data-testid="new-preset">
      <legend className="px-1 text-sm font-semibold text-fg">Nouveau préréglage {KIND_NAMES[kind]}</legend>
      {field("Nom", <Input id={`${id}-name`} value={name} maxLength={60} onChange={(event) => setName(event.currentTarget.value)} />, "name")}
      {kind === "image" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {field(
            "Format",
            <Select id={`${id}-format`} value={format} onChange={(event) => setFormat(event.currentTarget.value as ImageFormat)}>
              {IMAGE_FORMATS.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </Select>,
            "format",
          )}
          {field("Plus grand côté (px, 0 = taille d'origine)", <Input id={`${id}-edge`} inputMode="numeric" value={edge} onChange={(event) => setEdge(event.currentTarget.value)} />, "edge")}
          {field("Qualité (%)", <Input id={`${id}-quality`} inputMode="numeric" value={quality} onChange={(event) => setQuality(event.currentTarget.value)} />, "quality")}
        </div>
      )}
      {kind === "video" && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {field("Largeur (px)", <Input id={`${id}-width`} inputMode="numeric" value={width} onChange={(event) => setWidth(event.currentTarget.value)} />, "width")}
          {field("Hauteur (px)", <Input id={`${id}-height`} inputMode="numeric" value={height} onChange={(event) => setHeight(event.currentTarget.value)} />, "height")}
          {field(
            "Images par seconde",
            <Select id={`${id}-fps`} value={fps} onChange={(event) => setFps(event.currentTarget.value)}>
              {VIDEO_FPS.map((value) => (
                <option key={value} value={value}>
                  {value} fps
                </option>
              ))}
            </Select>,
            "fps",
          )}
          {field("Débit (Mbit/s)", <Input id={`${id}-bitrate`} inputMode="decimal" value={bitrate} onChange={(event) => setBitrate(event.currentTarget.value)} />, "bitrate")}
        </div>
      )}
      {kind === "audio" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {field(
            "Fréquence d'échantillonnage",
            <Select id={`${id}-rate`} value={sampleRate} onChange={(event) => setSampleRate(event.currentTarget.value)}>
              <option value="48000">48 kHz</option>
              <option value="44100">44.1 kHz</option>
            </Select>,
            "rate",
          )}
          {field(
            "Profondeur",
            <Select id={`${id}-depth`} value={bitDepth} onChange={(event) => setBitDepth(event.currentTarget.value)}>
              <option value="16">16-bit</option>
              <option value="24">24-bit</option>
            </Select>,
            "depth",
          )}
          {field(
            "Canaux",
            <Select id={`${id}-channels`} value={channels} onChange={(event) => setChannels(event.currentTarget.value)}>
              <option value="2">Stéréo</option>
              <option value="1">Mono</option>
            </Select>,
            "channels",
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="h-11" onClick={create}>
          Enregistrer le préréglage
        </Button>
        <Button variant="ghost" size="sm" className="h-11" onClick={() => setOpen(false)}>
          Annuler
        </Button>
      </div>
    </fieldset>
  );
}

function QueueList({ jobs, queue }: { jobs: readonly ExportJob[]; queue: ExportQueue }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const job of jobs) if (job.result) next[job.id] = urls[job.id] ?? URL.createObjectURL(job.result.blob);
    for (const [id, url] of Object.entries(urls)) if (!next[id]) URL.revokeObjectURL(url);
    if (Object.keys(next).length !== Object.keys(urls).length || Object.keys(next).some((id) => next[id] !== urls[id])) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUrls(next);
    }
  }, [jobs, urls]);

  const active = jobs.some((job) => job.status === "queued" || job.status === "running");
  const finished = jobs.some((job) => job.status !== "queued" && job.status !== "running");

  return (
    <section aria-labelledby="export-queue-title" className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="export-queue-title" className="text-base font-semibold text-fg">
          3. File d&apos;attente
        </h2>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" className="h-11" disabled={!active} onClick={() => queue.cancelAll()}>
            Tout annuler
          </Button>
          <Button variant="ghost" size="sm" className="h-11" disabled={!finished} onClick={() => queue.clearFinished()}>
            Effacer les terminés
          </Button>
        </div>
      </div>
      {active && <p className="text-xs text-fg-muted">Garde cette page ouverte pendant l&apos;export : les vidéos sont enregistrées en temps réel.</p>}
      {jobs.length === 0 ? (
        <p className="text-sm text-fg-muted">Aucun export pour l&apos;instant.</p>
      ) : (
        <ul aria-label="Exports" className="flex flex-col gap-2">
          {jobs.map((job) => (
            <li key={job.id} className="flex flex-col gap-2 rounded-md border border-line p-3" data-testid="export-job" data-status={job.status}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-sm font-medium text-fg">{job.title}</span>
                <span className="text-xs text-fg-muted">{job.presetName}</span>
              </div>
              {(job.status === "running" || job.status === "queued") && (
                <Progress label={`Progression de ${job.title}`} value={job.progress === null ? undefined : Math.round(job.progress * 100)} showValue={job.progress !== null} />
              )}
              <p className="text-xs text-fg-muted" data-testid="export-job-detail">
                {job.status === "failed" ? job.error : job.detail}
              </p>
              <div className="flex flex-wrap gap-2">
                {(job.status === "running" || job.status === "queued") && (
                  <Button variant="ghost" size="sm" className="h-11" onClick={() => queue.cancel(job.id)}>
                    Annuler
                  </Button>
                )}
                {job.result && urls[job.id] && (
                  <a href={urls[job.id]} download={job.result.filename} className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg">
                    Télécharger {job.result.filename} ({(job.result.blob.size / 1024 / 1024).toFixed(1)} Mo)
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
