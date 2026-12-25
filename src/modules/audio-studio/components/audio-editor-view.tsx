"use client";

import Link from "next/link";
import { useRouteId } from "@/lib/route-id";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pill } from "@/components/ui/pill";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { cn } from "@/lib/cn";
import { signInWithReturn } from "@/modules/accounts/routes";
import { EditorNotice, type NoticeState } from "@/modules/projects/components/notice";
import { SessionGate } from "@/modules/projects/components/session-gate";
import { projectRoutes } from "@/modules/projects/routes";
import type { SessionManager } from "@/services/auth/session-manager";
import { mediaApiFor } from "@/services/media/session-media-api";
import { describeProjectError, type ProjectAction } from "@/services/projects/errors";
import type { ProjectsService } from "@/services/projects/projects-api";
import type { Project } from "@/types/projects";
import { PreviewPlayer } from "../audio-engine";
import type { AudioEditSnapshot, SessionErrorAction } from "../model/edit-session";
import { formatTime } from "../model/operations";
import { playbackPlan, playbackStart } from "../model/playback";
import { audioRoutes, isAudioProjectKind } from "../routes";
import { useAudioSession } from "../use-audio-session";
import { editableDurationMs, useSourceAudio, type SourceAudioState } from "../use-source-audio";
import { AudioIcon } from "./audio-icons";
import { AudioSourcePicker } from "./audio-source-picker";
import { CleanPanel } from "./clean-panel";
import { LevelsPanel, RegionsPanel, TrimPanel } from "./edit-panels";
import { MixEditor } from "./mix/mix-editor";
import { describeHistoryEntry, HistoryList } from "./history-list";
import { WaveformView, type Selection } from "./waveform-view";

/** /audio-studio/[projectId]: the audio editor of one audio or mixed project. */
export function AudioEditorView() {
  const projectId = useRouteId("projectId");
  return (
    // No animation class here: a transform on an ancestor would break the full-screen (fixed) editor.
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
      <SessionGate returnPath={audioRoutes.editor(projectId)}>
        {(service) => <ProjectLoader key={projectId} projectId={projectId} service={service} />}
      </SessionGate>
    </div>
  );
}

type LoadState = { status: "loading" } | { status: "error"; message: string; notFound: boolean } | { status: "ready"; project: Project };

function ProjectLoader({ projectId, service }: { projectId: string; service: ProjectsService }) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const { manager } = useSession();

  useEffect(() => {
    const controller = new AbortController();
    service.getProject(projectId, controller.signal).then(
      (project) => setState({ status: "ready", project }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const described = describeProjectError(error, "load");
        setState({ status: "error", message: described.message, notFound: described.notFound });
      },
    );
    return () => controller.abort();
  }, [service, projectId, attempt]);

  if (state.status === "loading" || !manager) {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-4">
        <span className="sr-only">Chargement du projet audio…</span>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-56" />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="flex flex-col items-start gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">{state.notFound ? "Projet introuvable" : "Studio audio"}</h1>
        <Alert tone="danger" title={state.notFound ? "Ce projet n'est pas disponible" : "Le projet n'a pas pu être chargé"}>
          {state.message}
        </Alert>
        <div className="flex flex-wrap gap-2">
          {!state.notFound && (
            <Button
              variant="secondary"
              onClick={() => {
                setState({ status: "loading" });
                setAttempt((value) => value + 1);
              }}
            >
              Réessayer
            </Button>
          )}
          <ButtonLink href={audioRoutes.list} variant="secondary">
            Retour aux projets audio
          </ButtonLink>
        </div>
      </div>
    );
  }
  const { project } = state;
  if (!isAudioProjectKind(project.kind)) {
    return (
      <div className="flex flex-col items-start gap-4">
        <h1 className="text-2xl font-semibold tracking-tight break-words text-fg">{project.name}</h1>
        <Alert tone="info" title="Ce n'est pas un projet audio">
          Le studio audio ne modifie que les projets audio et mixtes. Ce projet se gère depuis Projets.
        </Alert>
        <ButtonLink href={projectRoutes.detail(project.id)} variant="secondary">
          Ouvrir dans Projets
        </ButtonLink>
      </div>
    );
  }
  return <AudioEditor project={project} service={service} manager={manager} />;
}

const errorActions: Record<SessionErrorAction, ProjectAction> = {
  load: "audio_state",
  refresh: "audio_state",
  edit: "audio_edit",
  undo: "undo",
  redo: "redo",
};

function noticeOf(snapshot: AudioEditSnapshot): (NoticeState & { sessionEnded?: boolean }) | null {
  if (snapshot.error) {
    const described = describeProjectError(snapshot.error.error, errorActions[snapshot.error.action]);
    const titles: Record<SessionErrorAction, string> = {
      load: "Les modifications n'ont pas pu être chargées",
      refresh: "Le dernier état n'a pas pu être chargé",
      edit: "La retouche n'a pas été enregistrée",
      undo: "L'annulation a échoué",
      redo: "Le rétablissement a échoué",
    };
    return { tone: "danger", title: titles[snapshot.error.action], text: described.message, sessionEnded: described.sessionEnded };
  }
  const notice = snapshot.notice;
  if (!notice) return null;
  switch (notice.kind) {
    case "nothing_to_undo":
      return { tone: "info", title: "Il n'y a rien à annuler." };
    case "nothing_to_redo":
      return { tone: "info", title: "Il n'y a rien à rétablir." };
    case "conflict":
      return {
        tone: "warning",
        title: "Ce projet a changé dans un autre onglet ou sur un autre appareil",
        text: notice.rebased ? "Le dernier état a été chargé et ta retouche a été appliquée par-dessus." : "Le dernier état a été chargé. Vérifie-le et réessaie.",
      };
    case "undone":
      return { tone: "success", title: "Annulé", text: describeHistoryEntry(notice.operation) };
    case "redone":
      return { tone: "success", title: "Rétabli", text: describeHistoryEntry(notice.operation) };
  }
}

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && !["range", "checkbox", "radio", "button", "file"].includes(target.type);
}

type PanelId = "levels" | "trim" | "regions" | "clean";
const panels: { id: PanelId; label: string; icon: "levels" | "trim" | "region" | "sparkle" }[] = [
  { id: "levels", label: "Niveaux", icon: "levels" },
  { id: "trim", label: "Couper", icon: "trim" },
  { id: "regions", label: "Régions", icon: "region" },
  { id: "clean", label: "Nettoyer", icon: "sparkle" },
];

const newRegionId = () => globalThis.crypto.randomUUID();

function AudioEditor({ project, service, manager }: { project: Project; service: ProjectsService; manager: SessionManager }) {
  const api = useMemo(() => mediaApiFor(manager), [manager]);
  const { session, snapshot } = useAudioSession(service, project.id);
  const [picking, setPicking] = useState(false);
  const [audioAttempt, setAudioAttempt] = useState(0);
  const [panel, setPanel] = useState<PanelId>("levels");
  const [mode, setMode] = useState<"recording" | "mix" | null>(null);
  const [cleanedName, setCleanedName] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);
  const playerRef = useRef<PreviewPlayer | null>(null);
  const source = useSourceAudio(api, snapshot.state.sourceMediaId, audioAttempt);
  const readOnly = project.deleted_at !== null;
  const ready = snapshot.status === "ready";
  const historyBusy = snapshot.history.busy !== null;
  const audioReady = source.status === "ready";
  const durationMs = audioReady ? editableDurationMs(source.recording, source.media) : 0;
  const editingDisabled = readOnly || !ready || historyBusy || !audioReady;
  const state = snapshot.state;
  const plan = audioReady ? playbackPlan(state, durationMs) : null;
  const planKey = plan ? `${plan.startMs}:${plan.endMs}:${plan.gain}:${plan.fadeInMs}:${plan.fadeOutMs}` : "";
  const shownRegionId = state.regions.some((region) => region.id === selectedRegionId) ? selectedRegionId : null;

  const player = () => (playerRef.current ??= new PreviewPlayer());

  const stop = useCallback(() => {
    const player = playerRef.current;
    if (player?.playing) setPlayheadMs(Math.round(player.stop()));
    setPlaying(false);
  }, []);

  const start = async (fromMs: number) => {
    if (source.status !== "ready" || !plan) return;
    setPlayError(null);
    try {
      const from = playbackStart(plan, fromMs);
      await player().play(source.recording.buffer, plan, from, () => {
        setPlaying(false);
        setPlayheadMs(plan.endMs);
      });
      setPlayheadMs(from);
      setPlaying(true);
    } catch {
      setPlaying(false);
      setPlayError("Ce navigateur n'a pas pu lancer la lecture. Réessaie, ou vérifie que la page a le droit de jouer du son.");
    }
  };

  const togglePlay = () => {
    if (playing) stop();
    else void start(playheadMs);
  };

  // Playhead while playing.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const current = playerRef.current;
      if (current?.playing) setPlayheadMs(Math.round(current.positionMs()));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // An edit while playing restarts the preview from where it is, with the new state.
  const restartRef = useRef<string>("");
  useEffect(() => {
    if (restartRef.current === planKey) return;
    const previous = restartRef.current;
    restartRef.current = planKey;
    if (!previous || !playing) return;
    const position = playerRef.current?.stop() ?? playheadMs;
    void start(position);
  });

  // Stop on unmount and when the recording changes.
  useEffect(
    () => () => {
      playerRef.current?.stop();
    },
    [],
  );
  const mediaId = state.sourceMediaId;
  useEffect(() => {
    stop();
  }, [mediaId, stop]);

  // Cmd/Ctrl+Z undo, Shift+Cmd/Ctrl+Z (or Ctrl+Y) redo.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextField(event.target) || event.altKey) return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && (key === "z" || key === "y")) {
        event.preventDefault();
        if (readOnly) return;
        if (key === "y" || event.shiftKey) void session.redo();
        else void session.undo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [session, readOnly]);

  // Warn before leaving while edits are being saved.
  useEffect(() => {
    if (!snapshot.saving) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [snapshot.saving]);

  const notice = noticeOf(snapshot);
  // Opens on the mix when the project has a mix and no recording.
  const shownMode = mode ?? (ready && !state.sourceMediaId && (state.mix?.tracks.length ?? 0) > 0 ? "mix" : "recording");
  const changeMode = (next: "recording" | "mix") => {
    stop();
    setMode(next);
  };
  const showPicker = shownMode === "recording" && ready && !readOnly && (picking || !state.sourceMediaId);
  const panelProps = {
    state,
    durationMs,
    disabled: editingDisabled,
    preview: (next: typeof state) => session.preview(next),
    commit: (next?: typeof state) => void session.commit(next),
  };

  const iconButton =
    "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-fg transition-colors hover:bg-surface-hover disabled:pointer-events-none disabled:text-fg-subtle/50";

  return (
    /*
     * Full screen on phones: top bar, the view switch and playback, then the
     * waveform, the active panel (scrolls) and the panel strip at the bottom.
     * Multitrack fills the space below the top rows. Desktop: two columns.
     */
    <div
      data-testid="audio-editor"
      className="fixed inset-0 z-40 flex flex-col bg-canvas pt-[env(safe-area-inset-top)] lg:static lg:z-auto lg:-mx-8 lg:-my-6 lg:h-[calc(100dvh-var(--spacing-topbar))]"
    >
      <header className="flex shrink-0 items-center gap-1 px-2 py-1.5 lg:px-4">
        <Link href={audioRoutes.list} aria-label="Tous les projets audio" className={iconButton}>
          <Icon name="chevronLeft" size={24} />
        </Link>
        <div className="flex min-w-0 flex-1 flex-col px-1">
          <h1 className="truncate text-[15px] font-semibold text-fg">{project.name}</h1>
          <span role="status" aria-live="polite" className="truncate text-xs text-fg-subtle" data-testid="save-status">
            {!ready ? "" : snapshot.saving ? "Enregistrement…" : snapshot.previewing ? "Modification…" : "Tout est enregistré"}
          </span>
        </div>
        {project.kind === "mixed" && <Pill tone="neutral">Mixte</Pill>}
        {readOnly && <Pill tone="warning">Dans la corbeille</Pill>}
        <div role="toolbar" aria-label="Éditeur" className="flex shrink-0 items-center">
          <button
            type="button"
            className={iconButton}
            aria-label={snapshot.history.busy === "undo" ? "Annulation…" : "Annuler"}
            title="Annuler"
            disabled={readOnly || !snapshot.history.canUndo}
            aria-disabled={snapshot.history.busy === "undo" || undefined}
            aria-keyshortcuts="Control+Z Meta+Z"
            onClick={() => void session.undo()}
          >
            <Icon name="undo" size={21} />
          </button>
          <button
            type="button"
            className={iconButton}
            aria-label={snapshot.history.busy === "redo" ? "Rétablissement…" : "Rétablir"}
            title="Rétablir"
            disabled={readOnly || !snapshot.history.canRedo}
            aria-disabled={snapshot.history.busy === "redo" || undefined}
            aria-keyshortcuts="Shift+Control+Z Shift+Meta+Z"
            onClick={() => void session.redo()}
          >
            <Icon name="redo" size={21} />
          </button>
        </div>
      </header>

      <div className="flex shrink-0 flex-col gap-2 px-3 pb-2 lg:px-4">
        {readOnly && (
          <Alert tone="warning" title="Ce projet est dans la corbeille">
            Restaure-le depuis{" "}
            <Link href={projectRoutes.list} className="underline">
              Projets
            </Link>{" "}
            pour modifier l&apos;enregistrement. Les modifications sont affichées en lecture seule.
          </Alert>
        )}
        {ready && (
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              label="Vue de l'éditeur"
              value={shownMode}
              onValueChange={changeMode}
              options={[
                { value: "recording", label: "Enregistrement" },
                { value: "mix", label: "Multipiste" },
              ]}
            />
            {shownMode === "recording" && (
              <div className="ml-auto flex items-center gap-2">
                {audioReady && (
                  <span className="text-sm text-fg-muted tabular-nums" data-testid="playhead">
                    <span className="sr-only">Tête de lecture </span>
                    {formatTime(playheadMs, 2)} / {formatTime(durationMs, 2)}
                  </span>
                )}
                <button
                  type="button"
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-fg text-canvas disabled:opacity-40"
                  aria-label={playing ? "Arrêter" : "Lecture"}
                  disabled={!audioReady}
                  aria-keyshortcuts="Space"
                  onClick={togglePlay}
                >
                  {playing ? <AudioIcon name="stop" size={20} /> : <Icon name="play" size={20} />}
                </button>
              </div>
            )}
          </div>
        )}
        <EditorNotice notice={notice} />
        {notice?.sessionEnded && (
          <ButtonLink href={signInWithReturn(audioRoutes.editor(project.id))} variant="secondary" className="self-start">
            Se reconnecter
          </ButtonLink>
        )}
        {cleanedName && (
          <EditorNotice
            notice={{ tone: "success", title: "Enregistrement nettoyé sauvegardé", text: `« ${cleanedName} » est maintenant l'enregistrement de ce projet. L'original est toujours dans ta bibliothèque (Changer d'enregistrement).` }}
          />
        )}
        {playError && (
          <Alert tone="warning" title="La lecture n'a pas démarré">
            {playError}
          </Alert>
        )}
      </div>

      {snapshot.status === "loading" ? (
        <div role="status" aria-live="polite" className="p-3">
          <span className="sr-only">Chargement des retouches…</span>
          <Skeleton className="h-56" />
        </div>
      ) : snapshot.status === "error" ? (
        <div className="p-4">
          <Button variant="secondary" onClick={() => void session.load()}>
            Réessayer
          </Button>
        </div>
      ) : shownMode === "mix" ? (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[calc(1rem+env(safe-area-inset-bottom))] lg:px-4">
        <MixEditor
          api={api}
          projectId={project.id}
          projectName={project.name}
          state={state}
          disabled={readOnly || !ready || historyBusy}
          preview={(next) => session.preview(next)}
          commit={(next) => void session.commit(next)}
          cancelPreview={() => session.cancelPreview()}
          source={audioReady && state.sourceMediaId ? { mediaId: state.sourceMediaId, durationMs } : null}
        />
        </div>
      ) : showPicker ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[env(safe-area-inset-bottom)] lg:px-6">
        <AudioSourcePicker
          api={api}
          projectId={project.id}
          currentMediaId={state.sourceMediaId}
          disabled={historyBusy}
          onCancel={state.sourceMediaId ? () => setPicking(false) : undefined}
          onChoose={(media) => {
            setPicking(false);
            if (media.id === state.sourceMediaId) return;
            setSelection(null);
            setSelectedRegionId(null);
            setPlayheadMs(0);
            session.commit({ ...state, sourceMediaId: media.id });
            void session.flush();
          }}
        />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_23rem] lg:gap-4 lg:px-4 lg:pb-4">
          <div className="flex shrink-0 flex-col gap-2 px-3 pb-3 lg:px-0">
            <SourceView
              source={source}
              onRetry={() => setAudioAttempt((value) => value + 1)}
              onChange={readOnly ? undefined : () => setPicking(true)}
              render={(ready) => (
                <WaveformView
                  recording={ready.recording}
                  durationMs={durationMs}
                  state={state}
                  disabled={editingDisabled}
                  playheadMs={playheadMs}
                  playing={playing}
                  onSeek={(ms) => {
                    if (playing) {
                      playerRef.current?.stop();
                      void start(ms);
                    } else setPlayheadMs(ms);
                  }}
                  onTogglePlay={togglePlay}
                  selection={selection}
                  onSelectionChange={setSelection}
                  selectedRegionId={shownRegionId}
                  onSelectRegion={(id) => {
                    setSelectedRegionId(id);
                    if (id) setPanel("regions");
                  }}
                  preview={(next) => session.preview(next)}
                  commit={(next) => void session.commit(next)}
                  cancelPreview={() => session.cancelPreview()}
                />
              )}
            />
          </div>
          <aside className="flex min-h-0 flex-1 flex-col border-t border-line lg:rounded-2xl lg:border">
            <div
              role="tabpanel"
              id={`audio-panel-${panel}`}
              aria-labelledby={`audio-tab-${panel}`}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3"
            >
              {panel === "levels" ? (
                <LevelsPanel {...panelProps} />
              ) : panel === "trim" ? (
                <TrimPanel {...panelProps} selection={selection} />
              ) : panel === "clean" ? (
                source.status === "ready" ? (
                  <CleanPanel
                    api={api}
                    projectId={project.id}
                    buffer={source.recording.buffer}
                    sourceFilename={source.media?.filename ?? null}
                    state={state}
                    durationMs={durationMs}
                    selection={selection}
                    disabled={editingDisabled}
                    onUseCleaned={(media) => {
                      setCleanedName(media.filename);
                      setSelection(null);
                      setSelectedRegionId(null);
                      session.commit({ ...state, sourceMediaId: media.id });
                      void session.flush();
                    }}
                  />
                ) : (
                  <p className="text-sm text-fg-muted">L&apos;enregistrement doit d&apos;abord être chargé.</p>
                )
              ) : (
                <RegionsPanel
                  {...panelProps}
                  selection={selection}
                  selectedRegionId={shownRegionId}
                  onSelectRegion={setSelectedRegionId}
                  onSelectionChange={setSelection}
                  newId={newRegionId}
                />
              )}
              <section aria-labelledby="audio-history-title" className="mt-6 border-t border-line pt-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 id="audio-history-title" className="text-xs font-semibold tracking-eyebrow text-fg-subtle uppercase">
                    Historique
                  </h2>
                  {ready && !readOnly && state.sourceMediaId && !picking && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-11"
                      disabled={historyBusy}
                      onClick={() => {
                        stop();
                        setPicking(true);
                      }}
                    >
                      <Icon name="audio" size={16} />
                      Changer d&apos;enregistrement
                    </Button>
                  )}
                </div>
                <HistoryList items={snapshot.recent} head={snapshot.headSequence} />
                {audioReady && (
                  <p className="mt-3 text-xs text-fg-subtle">
                    Aperçu seulement : le gain, les fondus et la coupe sont appliqués pendant la lecture dans ce navigateur ; le fichier d&apos;origine ne change jamais. Utilise Multipiste pour mixer et exporter un fichier WAV.
                  </p>
                )}
              </section>
            </div>
            <div
              role="tablist"
              aria-label="Panneaux de montage"
              className="flex shrink-0 overflow-x-auto border-t border-line px-1 pb-[env(safe-area-inset-bottom)] [scrollbar-width:none] lg:order-first lg:border-t-0 lg:border-b lg:pb-0"
            >
              {panels.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  id={`audio-tab-${entry.id}`}
                  aria-selected={entry.id === panel}
                  aria-controls={`audio-panel-${entry.id}`}
                  tabIndex={entry.id === panel ? 0 : -1}
                  onClick={() => setPanel(entry.id)}
                  onKeyDown={(event) => {
                    const index = panels.findIndex((item) => item.id === panel);
                    const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : null;
                    if (next === null) return;
                    event.preventDefault();
                    const target = panels[(next + panels.length) % panels.length];
                    setPanel(target.id);
                    document.getElementById(`audio-tab-${target.id}`)?.focus();
                  }}
                  className={cn(
                    "relative flex min-h-16 min-w-[4.5rem] flex-1 shrink-0 flex-col items-center justify-center gap-1 px-2 text-[11px] font-medium text-fg-subtle hover:text-fg",
                    "aria-selected:text-fg aria-selected:after:absolute aria-selected:after:bottom-1.5 aria-selected:after:size-1 aria-selected:after:rounded-full aria-selected:after:bg-accent",
                  )}
                >
                  <AudioIcon name={entry.icon} size={22} />
                  {entry.label}
                </button>
              ))}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

function SourceView({
  source,
  onRetry,
  onChange,
  render,
}: {
  source: SourceAudioState;
  onRetry: () => void;
  onChange?: () => void;
  render: (ready: Extract<SourceAudioState, { status: "ready" }>) => ReactNode;
}) {
  if (source.status === "ready") return <>{render(source)}</>;
  if (source.status === "error") {
    const type = source.contentType || source.media?.content_type || "";
    const messages = {
      network: { title: "L'enregistrement n'a pas pu être téléchargé", text: "Vérifie ta connexion et réessaie. L'original reste intact." },
      missing: { title: "L'enregistrement n'est plus dans ta bibliothèque", text: "Il a été supprimé de la bibliothèque. Choisis un autre enregistrement ; tes modifications sont gardées." },
      decode: {
        title: "Ce navigateur ne peut pas décoder cet enregistrement",
        text: `${type ? `Le format (${type}) ` : "Le format "}n'a pas pu être décodé ici : les navigateurs diffèrent (AAC, Ogg ou FLAC ne se lisent pas partout). Essaie un autre navigateur ou choisis un autre enregistrement. L'original reste intact.`,
      },
      unsupported: {
        title: "Ce navigateur ne peut pas lire de son ici",
        text: "Web Audio n'est pas disponible dans ce navigateur : la forme d'onde et l'aperçu ne peuvent pas s'afficher. L'original reste intact.",
      },
    } as const;
    const message = messages[source.reason];
    return (
      <div className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface p-4" data-testid="source-error">
        <Alert tone={source.reason === "decode" || source.reason === "unsupported" ? "warning" : "danger"} title={message.title}>
          {message.text}
        </Alert>
        <div className="flex flex-wrap gap-2">
          {source.reason === "network" && (
            <Button variant="secondary" onClick={onRetry}>
              Réessayer
            </Button>
          )}
          {onChange && (
            <Button variant="secondary" onClick={onChange}>
              Choisir un autre enregistrement
            </Button>
          )}
        </div>
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{source.status === "loading" && source.phase === "decode" ? "Décodage de l'enregistrement…" : "Chargement de l'enregistrement…"}</span>
      <Skeleton className="h-56" />
    </div>
  );
}
