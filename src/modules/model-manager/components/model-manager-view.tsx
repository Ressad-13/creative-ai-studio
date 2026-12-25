"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { PageContainer, PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import { useSession } from "@/hooks/use-session";
import { defaultChunkTransport } from "@/services/media/chunk-transport";
import type { MediaApi } from "@/services/media/media-api";
import { mediaApiFor } from "@/services/media/session-media-api";
import { createMediaUpload } from "@/services/media/upload";
import type { Media } from "@/types/media";
import { installedInfo, loadModel, removeBackground, removeModel, transcribe, upscale, deviceCapabilities, type ImageResult, type InstalledInfo } from "../engine";
import { capabilityVerdict, formatBytes, MODEL_CATALOG, modelById, SUBTITLE_LANGUAGES, UPSCALE_MAX_INPUT_EDGE, type DeviceCapabilities, type ModelEntry } from "../model/catalog";
import { toSrt, toWebVtt, type Cue } from "../model/subtitles";

/** /model-manager: the free open models, their licences, downloads and the tools that use them. */
export function ModelManagerView() {
  const [installed, setInstalled] = useState<Record<string, InstalledInfo | undefined>>({});
  const refresh = useCallback(async () => {
    const next: Record<string, InstalledInfo> = {};
    for (const model of MODEL_CATALOG) next[model.id] = await installedInfo(model).catch(() => ({ installed: false, bytes: 0, files: 0 }));
    setInstalled(next);
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => void refresh(), [refresh]);

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Système"
        title="Outils sur l'appareil"
        description="Des modèles d'IA libres et gratuits qui tournent sur cet appareil. Télécharge un modèle une fois ; il marche ensuite hors ligne, et tes photos et sons ne quittent jamais l'appareil."
      />
      <DeviceCard />
      <section aria-labelledby="models-title" className="flex flex-col gap-3">
        <h2 id="models-title" className="text-lg font-semibold text-fg">
          Modèles
        </h2>
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {MODEL_CATALOG.map((model) => (
            <ModelCard key={model.id} model={model} info={installed[model.id]} onChange={refresh} />
          ))}
        </ul>
      </section>
      <section aria-labelledby="tools-title" className="flex flex-col gap-3">
        <h2 id="tools-title" className="text-lg font-semibold text-fg">
          Outils
        </h2>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <ImageTool kind="background" ready={installed.background?.installed ?? false} />
          <ImageTool kind="upscale" ready={installed.upscale?.installed ?? false} />
          <SubtitleTool ready={installed.subtitles?.installed ?? false} />
        </div>
      </section>
    </PageContainer>
  );
}

function DeviceCard() {
  const [device, setDevice] = useState<DeviceCapabilities | null>(null);
  useEffect(() => {
    void deviceCapabilities().then(setDevice);
  }, []);
  const verdict = device ? capabilityVerdict(device) : null;
  return (
    <section aria-labelledby="device-title" className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4" data-testid="device-card">
      <h2 id="device-title" className="text-base font-semibold text-fg">
        Cet appareil
      </h2>
      {!device || !verdict ? (
        <p className="text-sm text-fg-muted">Vérification…</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
            <dt className="text-fg-muted">WebGPU</dt>
            <dd className="text-fg" data-testid="device-webgpu">{device.webgpu ? "Disponible" : "Indisponible"}</dd>
            <dt className="text-fg-muted">WebAssembly SIMD</dt>
            <dd className="text-fg">{device.wasmSimd ? "Disponible" : "Indisponible"}</dd>
            <dt className="text-fg-muted">Cœurs du processeur</dt>
            <dd className="text-fg">{device.cores ?? "Non indiqué"}</dd>
            <dt className="text-fg-muted">Stockage libre pour cette app</dt>
            <dd className="text-fg">{device.storageFree !== null ? formatBytes(device.storageFree) : "Non indiqué"}</dd>
          </dl>
          <p className={verdict.ok ? "text-sm text-fg-muted" : "text-sm text-danger"} data-testid="device-verdict">
            {verdict.message}
          </p>
        </>
      )}
    </section>
  );
}

function ModelCard({ model, info, onChange }: { model: ModelEntry; info: InstalledInfo | undefined; onChange: () => Promise<void> }) {
  const [state, setState] = useState<{ phase: "idle" } | { phase: "downloading"; fraction: number | null; loaded: number } | { phase: "error"; message: string }>({ phase: "idle" });
  const download = async () => {
    setState({ phase: "downloading", fraction: null, loaded: 0 });
    try {
      await loadModel(model, (progress) => setState({ phase: "downloading", fraction: progress.fraction, loaded: progress.loadedBytes }));
      setState({ phase: "idle" });
    } catch (error) {
      setState({ phase: "error", message: `Le téléchargement a échoué : ${error instanceof Error ? error.message : "erreur inconnue"}. Vérifie la connexion et réessaie.` });
    }
    await onChange();
  };
  const remove = async () => {
    await removeModel(model);
    await onChange();
  };
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4" data-testid="model-card" data-model={model.id} data-installed={info?.installed ? "yes" : "no"}>
      <h3 className="text-base font-semibold text-fg">{model.name}</h3>
      <p className="text-sm text-fg-muted">{model.purpose}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-fg-muted">Licence</dt>
        <dd>
          <a href={model.license.url} target="_blank" rel="noreferrer" className="text-accent-fg underline">
            {model.license.name}
          </a>
        </dd>
        <dt className="text-fg-muted">Source</dt>
        <dd className="text-fg">{model.origin}</dd>
        <dt className="text-fg-muted">Télécharger</dt>
        <dd className="text-fg">environ {formatBytes(model.downloadBytes)}, gratuit</dd>
        <dt className="text-fg-muted">État</dt>
        <dd className="text-fg" data-testid="model-status">
          {info === undefined ? "Vérification…" : info.installed ? `Installé (${formatBytes(info.bytes)} sur cet appareil)` : "Non installé"}
        </dd>
      </dl>
      {state.phase === "downloading" && (
        <Progress label={`Téléchargement de ${model.name}`} value={state.fraction === null ? undefined : Math.round(state.fraction * 100)} showValue={state.fraction !== null} />
      )}
      {state.phase === "error" && (
        <p role="alert" className="text-sm text-danger">
          {state.message}
        </p>
      )}
      <div className="mt-auto flex flex-wrap gap-2">
        {!info?.installed && (
          <Button size="sm" className="h-11" disabled={state.phase === "downloading" || info === undefined} onClick={download}>
            {state.phase === "downloading" ? "Téléchargement…" : "Télécharger"}
          </Button>
        )}
        {info?.installed && (
          <Button variant="ghost" size="sm" className="h-11" onClick={remove}>
            Supprimer de cet appareil
          </Button>
        )}
      </div>
    </li>
  );
}

// --- Inputs ----------------------------------------------------------------------

function useLibrary(): MediaApi | null {
  const { manager, status } = useSession();
  return useMemo(() => (manager && status === "signed_in" ? mediaApiFor(manager) : null), [manager, status]);
}

/** A file from the device, or from the media library when signed in. */
function SourcePicker({ accept, kind, label, onPick, disabled }: { accept: string; kind: "image" | "audio" | "video"; label: string; onPick: (file: Blob, name: string, projectId: string | null) => void; disabled: boolean }) {
  const id = useId();
  const api = useLibrary();
  const [items, setItems] = useState<Media[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openLibrary = async () => {
    if (!api) return;
    const kinds = kind === "image" ? (["image"] as const) : (["audio", "video"] as const);
    try {
      const lists = await Promise.all(kinds.map((entry) => api.list({ kind: entry, status: "ready", limit: 50 })));
      setItems(lists.flatMap((list) => list.items).filter((media) => media.status === "ready"));
    } catch {
      setError("La bibliothèque n'a pas pu être chargée.");
    }
  };
  const pickMedia = async (mediaId: string) => {
    const media = items?.find((entry) => entry.id === mediaId);
    if (!media || !api) return;
    setLoading(true);
    setError(null);
    try {
      const link = await api.downloadLink(media.id);
      const response = await fetch(link.url, { cache: "no-store" });
      if (!response.ok) throw new Error();
      onPick(await response.blob(), media.filename, media.project_id ?? null);
    } catch {
      setError("Le fichier n'a pas pu être téléchargé.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor={`${id}-file`}
        className={`inline-flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-line-strong px-4 text-sm font-medium text-fg ${disabled ? "pointer-events-none opacity-50" : "hover:bg-surface-hover"}`}
      >
        {label}
      </label>
      <input
        id={`${id}-file`}
        type="file"
        accept={accept}
        className="sr-only"
        disabled={disabled}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) onPick(file, file.name, null);
        }}
      />
      {api && items === null && (
        <Button variant="ghost" size="sm" className="h-11" disabled={disabled} onClick={openLibrary}>
          Ou choisis dans la bibliothèque
        </Button>
      )}
      {api && items !== null && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-library`} className="text-sm font-medium text-fg">
            Depuis la bibliothèque
          </label>
          <Select id={`${id}-library`} defaultValue="" disabled={disabled || loading} onChange={(event) => void pickMedia(event.currentTarget.value)}>
            <option value="" disabled>
              {items.length ? "Choisir un fichier" : "Rien de ce type pour l'instant"}
            </option>
            {items.map((media) => (
              <option key={media.id} value={media.id}>
                {media.filename}
              </option>
            ))}
          </Select>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function baseName(name: string): string {
  return name.replace(/\.[a-z0-9]{1,5}$/i, "") || "file";
}

function useSaveToLibrary() {
  const api = useLibrary();
  const [status, setStatus] = useState<string | null>(null);
  const save = async (blob: Blob, filename: string, projectId: string | null) => {
    if (!api) return;
    setStatus("Enregistrement dans la bibliothèque…");
    const upload = createMediaUpload(new File([blob], filename, { type: blob.type }), { api, transport: defaultChunkTransport(), projectId });
    await upload.start();
    const snapshot = upload.getSnapshot();
    setStatus(snapshot.phase === "done" ? "Enregistré dans ta bibliothèque." : `Non enregistré : ${snapshot.error?.message ?? "l'envoi a échoué"}.`);
  };
  return { canSave: api !== null, status, save, reset: () => setStatus(null) };
}

// --- Tools ---------------------------------------------------------------------

function NeedsModel({ model }: { model: ModelEntry }) {
  return <p className="text-sm text-fg-muted">Télécharge « {model.name} » ci-dessus pour utiliser cet outil.</p>;
}

function ImageTool({ kind, ready }: { kind: "background" | "upscale"; ready: boolean }) {
  const model = modelById(kind);
  const [state, setState] = useState<{ phase: "idle" } | { phase: "working" } | { phase: "done"; result: ImageResult; url: string; filename: string; projectId: string | null } | { phase: "error"; message: string }>({ phase: "idle" });
  const library = useSaveToLibrary();
  useEffect(() => () => void (state.phase === "done" && URL.revokeObjectURL(state.url)), [state]);

  const run = async (blob: Blob, name: string, projectId: string | null) => {
    setState({ phase: "working" });
    library.reset();
    try {
      const result = kind === "background" ? await removeBackground(blob) : await upscale(blob);
      setState({ phase: "done", result, url: URL.createObjectURL(result.blob), filename: `${baseName(name)}-${kind === "background" ? "cutout" : "x2"}.png`, projectId });
    } catch (error) {
      setState({ phase: "error", message: error instanceof Error ? error.message : "Le modèle n'a pas pu traiter cette image." });
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4" data-testid={`tool-${kind}`}>
      <h3 className="text-base font-semibold text-fg">{kind === "background" ? "Enlever un fond" : "Agrandir une image ×2"}</h3>
      {kind === "upscale" && <p className="text-xs text-fg-muted">Les images de plus de {UPSCALE_MAX_INPUT_EDGE} px sont d&apos;abord réduites, pour que le résultat tienne dans la mémoire d&apos;un téléphone.</p>}
      {!ready ? <NeedsModel model={model} /> : <SourcePicker accept="image/*" kind="image" label="Choisir une photo" onPick={run} disabled={state.phase === "working"} />}
      {state.phase === "working" && <Progress label={`${model.name} travaille`} />}
      {state.phase === "working" && <p className="text-xs text-fg-muted">Traitement sur cet appareil…</p>}
      {state.phase === "error" && (
        <p role="alert" className="text-sm text-danger">
          {state.message}
        </p>
      )}
      {state.phase === "done" && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- a local blob preview */}
          <img src={state.url} alt="Résultat" className="max-h-72 w-full rounded-md bg-[repeating-conic-gradient(#8884_0%_25%,transparent_0%_50%)] bg-[length:16px_16px] object-contain" data-testid="tool-result" />
          <p className="text-xs text-fg-muted" data-testid="tool-result-size">
            {state.result.width} × {state.result.height} px, PNG{state.result.reduced ? " (image d'entrée réduite d'abord)" : ""}
          </p>
          <div className="flex flex-wrap gap-2">
            <a href={state.url} download={state.filename} className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg">
              Télécharger
            </a>
            {library.canSave && (
              <Button variant="secondary" size="sm" className="h-11" onClick={() => void library.save(state.result.blob, state.filename, state.projectId)}>
                Enregistrer dans la bibliothèque
              </Button>
            )}
          </div>
          {library.status && <p className="text-sm text-fg-muted" role="status">{library.status}</p>}
        </>
      )}
    </section>
  );
}

function SubtitleTool({ ready }: { ready: boolean }) {
  const id = useId();
  const model = modelById("subtitles");
  const [language, setLanguage] = useState("");
  const [state, setState] = useState<{ phase: "idle" } | { phase: "working"; detail: string } | { phase: "done"; cues: Cue[]; name: string } | { phase: "error"; message: string }>({ phase: "idle" });
  const files = useMemo(() => {
    if (state.phase !== "done") return null;
    const srt = new Blob([toSrt(state.cues)], { type: "application/x-subrip" });
    const vtt = new Blob([toWebVtt(state.cues)], { type: "text/vtt" });
    return { srt: URL.createObjectURL(srt), vtt: URL.createObjectURL(vtt) };
  }, [state]);
  useEffect(() => () => void (files && (URL.revokeObjectURL(files.srt), URL.revokeObjectURL(files.vtt))), [files]);

  const run = async (blob: Blob, name: string) => {
    setState({ phase: "working", detail: "Démarrage" });
    try {
      const cues = await transcribe(blob, language, (detail) => setState({ phase: "working", detail }));
      setState({ phase: "done", cues, name: baseName(name) });
    } catch (error) {
      setState({ phase: "error", message: error instanceof Error ? error.message : "La voix n'a pas pu être reconnue." });
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4" data-testid="tool-subtitles">
      <h3 className="text-base font-semibold text-fg">Sous-titres automatiques</h3>
      {!ready ? (
        <NeedsModel model={model} />
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-language`} className="text-sm font-medium text-fg">
              Langue parlée
            </label>
            <Select id={`${id}-language`} value={language} onChange={(event) => setLanguage(event.currentTarget.value)}>
              {SUBTITLE_LANGUAGES.map((entry) => (
                <option key={entry.code} value={entry.code}>
                  {entry.label}
                </option>
              ))}
            </Select>
          </div>
          <SourcePicker accept="audio/*,video/*" kind="audio" label="Choisir une vidéo ou un son" onPick={(blob, name) => void run(blob, name)} disabled={state.phase === "working"} />
        </>
      )}
      {state.phase === "working" && (
        <>
          <Progress label="La reconnaissance vocale travaille" />
          <p className="text-xs text-fg-muted">{state.detail}</p>
        </>
      )}
      {state.phase === "error" && (
        <p role="alert" className="text-sm text-danger">
          {state.message}
        </p>
      )}
      {state.phase === "done" && files && (
        <>
          {state.cues.length === 0 ? (
            <p className="text-sm text-fg-muted" data-testid="subtitle-empty">Aucune voix n&apos;a été reconnue dans ce fichier.</p>
          ) : (
            <ol className="max-h-60 overflow-y-auto rounded-md border border-line p-2 text-sm" data-testid="subtitle-cues">
              {state.cues.map((cue, index) => (
                <li key={index} className="py-0.5">
                  <span className="mr-2 font-mono text-xs text-fg-muted">{new Date(cue.startMs).toISOString().slice(14, 19)}</span>
                  {cue.text}
                </li>
              ))}
            </ol>
          )}
          <div className="flex flex-wrap gap-2">
            <a href={files.srt} download={`${state.name}.srt`} className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg">
              Télécharger le SRT
            </a>
            <a href={files.vtt} download={`${state.name}.vtt`} className="inline-flex min-h-11 items-center rounded-md border border-line-strong px-4 text-sm font-medium text-fg">
              Télécharger le WebVTT
            </a>
          </div>
          <p className="text-xs text-fg-muted">Importe le SRT dans le studio vidéo (Sous-titres) pour les placer sur une vidéo. Relis le texte : la reconnaissance automatique fait des erreurs.</p>
        </>
      )}
    </section>
  );
}
