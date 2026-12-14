"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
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
import { Notice, type NoticeState } from "@/modules/projects/components/notice";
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
  const { projectId } = useParams<{ projectId: string }>();
  return (
    <div className="mx-auto flex w-full max-w-7xl animate-fade-in flex-col gap-4 px-3 py-4 sm:px-6 sm:py-6 lg:px-8">
      <Link href={audioRoutes.list} className="-my-2 inline-flex min-h-11 items-center gap-2 self-start text-sm text-fg-muted hover:text-fg">
        <Icon name="arrowLeft" size={16} />
        All audio projects
      </Link>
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
        <span className="sr-only">Loading the audio project…</span>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-56" />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="flex flex-col items-start gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">{state.notFound ? "Project not found" : "Audio Studio"}</h1>
        <Alert tone="danger" title={state.notFound ? "This project is not available" : "The project could not be loaded"}>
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
              Try again
            </Button>
          )}
          <ButtonLink href={audioRoutes.list} variant="secondary">
            Back to audio projects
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
        <Alert tone="info" title="Not an audio project">
          The Audio Studio edits audio and mixed projects only. This project can be managed from Projects.
        </Alert>
        <ButtonLink href={projectRoutes.detail(project.id)} variant="secondary">
          Open in Projects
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
      load: "The edits could not be loaded",
      refresh: "The latest state could not be loaded",
      edit: "The edit was not saved",
      undo: "Undo failed",
      redo: "Redo failed",
    };
    return { tone: "danger", title: titles[snapshot.error.action], text: described.message, sessionEnded: described.sessionEnded };
  }
  const notice = snapshot.notice;
  if (!notice) return null;
  switch (notice.kind) {
    case "nothing_to_undo":
      return { tone: "info", title: "There is nothing to undo." };
    case "nothing_to_redo":
      return { tone: "info", title: "There is nothing to redo." };
    case "conflict":
      return {
        tone: "warning",
        title: "This project changed in another tab or on another device",
        text: notice.rebased ? "The latest state was loaded and your edit was applied on top of it." : "The latest state was loaded. Check it and try again.",
      };
    case "undone":
      return { tone: "success", title: "Undone", text: describeHistoryEntry(notice.operation) };
    case "redone":
      return { tone: "success", title: "Redone", text: describeHistoryEntry(notice.operation) };
  }
}

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && !["range", "checkbox", "radio", "button", "file"].includes(target.type);
}

type PanelId = "levels" | "trim" | "regions" | "clean";
const panels: { id: PanelId; label: string; icon: "levels" | "trim" | "region" | "sparkle" }[] = [
  { id: "levels", label: "Levels", icon: "levels" },
  { id: "trim", label: "Trim", icon: "trim" },
  { id: "regions", label: "Regions", icon: "region" },
  { id: "clean", label: "Clean", icon: "sparkle" },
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
      setPlayError("This browser could not start playback. Try again, or check that the page may play sound.");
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

  return (
    <>
      <header className="flex flex-col gap-1">
        <p className="text-xs font-medium tracking-[0.08em] text-accent uppercase">Audio Studio</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-xl font-semibold tracking-tight break-words text-fg sm:text-2xl">{project.name}</h1>
          {project.kind === "mixed" && <Pill tone="neutral">Mixed</Pill>}
          {readOnly && <Pill tone="warning">In trash</Pill>}
          <span role="status" aria-live="polite" className="text-sm text-fg-muted" data-testid="save-status">
            {!ready ? "" : snapshot.saving ? "Saving…" : snapshot.previewing ? "Editing…" : "All changes saved"}
          </span>
        </div>
      </header>

      {readOnly && (
        <Alert tone="warning" title="This project is in the trash">
          Restore it from{" "}
          <Link href={projectRoutes.list} className="underline">
            Projects
          </Link>{" "}
          to edit the recording. The edits are shown read-only.
        </Alert>
      )}

      {ready && (
        <SegmentedControl
          label="Editor view"
          value={shownMode}
          onValueChange={changeMode}
          options={[
            { value: "recording", label: "Recording" },
            { value: "mix", label: "Multitrack" },
          ]}
          className="self-start"
        />
      )}

      <div role="toolbar" aria-label="Editor" className="flex flex-wrap items-center gap-2">
        {shownMode === "recording" && (
          <Button variant="primary" disabled={!audioReady} aria-keyshortcuts="Space" onClick={togglePlay} className="min-w-28">
            {playing ? <AudioIcon name="stop" size={18} /> : <Icon name="play" size={18} />}
            {playing ? "Stop" : "Play"}
          </Button>
        )}
        <Button
          variant="secondary"
          disabled={readOnly || !snapshot.history.canUndo}
          aria-disabled={snapshot.history.busy === "undo" || undefined}
          aria-keyshortcuts="Control+Z Meta+Z"
          onClick={() => void session.undo()}
        >
          <Icon name="undo" size={18} />
          {snapshot.history.busy === "undo" ? "Undoing…" : "Undo"}
        </Button>
        <Button
          variant="secondary"
          disabled={readOnly || !snapshot.history.canRedo}
          aria-disabled={snapshot.history.busy === "redo" || undefined}
          aria-keyshortcuts="Shift+Control+Z Shift+Meta+Z"
          onClick={() => void session.redo()}
        >
          <Icon name="redo" size={18} />
          {snapshot.history.busy === "redo" ? "Redoing…" : "Redo"}
        </Button>
        {shownMode === "recording" && ready && !readOnly && state.sourceMediaId && !picking && (
          <Button
            variant="ghost"
            disabled={historyBusy}
            onClick={() => {
              stop();
              setPicking(true);
            }}
          >
            <Icon name="audio" size={18} />
            Change recording
          </Button>
        )}
        {shownMode === "recording" && audioReady && (
          <span className="ml-auto font-mono text-sm text-fg-muted tabular-nums" data-testid="playhead">
            <span className="sr-only">Playhead </span>
            {formatTime(playheadMs, 2)} / {formatTime(durationMs, 2)}
          </span>
        )}
      </div>

      <Notice notice={notice} />
      {notice?.sessionEnded && (
        <ButtonLink href={signInWithReturn(audioRoutes.editor(project.id))} variant="secondary" className="self-start">
          Sign in again
        </ButtonLink>
      )}
      {cleanedName && (
        <Alert tone="success" title="Cleaned recording saved">
          “{cleanedName}” is now the recording of this project. The original is still in your library (Change recording).
        </Alert>
      )}
      {playError && (
        <Alert tone="warning" title="Playback did not start">
          {playError}
        </Alert>
      )}

      {snapshot.status === "loading" ? (
        <div role="status" aria-live="polite">
          <span className="sr-only">Loading the edits…</span>
          <Skeleton className="h-56" />
        </div>
      ) : snapshot.status === "error" ? (
        <Button variant="secondary" className="self-start" onClick={() => void session.load()}>
          Try again
        </Button>
      ) : shownMode === "mix" ? (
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
      ) : showPicker ? (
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
      ) : (
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex min-w-0 flex-col gap-3">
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
            {audioReady && (
              <p className="text-xs text-fg-subtle">
                Preview only: the gain, fades and trim are applied while playing in this browser; the original file is never changed. Use Multitrack to mix and export a WAV file.
              </p>
            )}
          </div>
          <aside className="flex min-w-0 flex-col gap-4">
            <div role="tablist" aria-label="Edit panels" className="grid grid-cols-2 gap-1 rounded-lg sm:grid-cols-4 lg:grid-cols-2 border border-line bg-surface p-1">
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
                    "flex min-h-11 items-center justify-center gap-2 rounded-md px-2 text-sm font-medium text-fg-muted hover:text-fg",
                    "aria-selected:bg-surface-raised aria-selected:text-fg",
                  )}
                >
                  <AudioIcon name={entry.icon} size={18} />
                  {entry.label}
                </button>
              ))}
            </div>
            <div role="tabpanel" id={`audio-panel-${panel}`} aria-labelledby={`audio-tab-${panel}`} className="rounded-lg border border-line bg-surface p-4">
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
                  <p className="text-sm text-fg-muted">The recording must be loaded first.</p>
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
            </div>
            <section aria-labelledby="audio-history-title" className="rounded-lg border border-line bg-surface p-4">
              <h2 id="audio-history-title" className="mb-2 text-sm font-semibold text-fg">
                History
              </h2>
              <HistoryList items={snapshot.recent} head={snapshot.headSequence} />
            </section>
          </aside>
        </div>
      )}
    </>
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
      network: { title: "The recording could not be downloaded", text: "Check your connection and try again. The original is kept unchanged." },
      missing: { title: "The recording is no longer in your library", text: "It was deleted from the media library. Choose another recording; your edits are kept." },
      decode: {
        title: "This browser cannot decode this recording",
        text: `${type ? `The format (${type}) ` : "The format "}could not be decoded here: browsers differ (AAC, Ogg or FLAC are not readable everywhere). Try another browser or choose another recording. The original is kept unchanged.`,
      },
      unsupported: {
        title: "This browser cannot play audio here",
        text: "Web Audio is not available in this browser, so the waveform and the preview cannot be shown. The original is kept unchanged.",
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
              Try again
            </Button>
          )}
          {onChange && (
            <Button variant="secondary" onClick={onChange}>
              Choose another recording
            </Button>
          )}
        </div>
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{source.status === "loading" && source.phase === "decode" ? "Decoding the recording…" : "Loading the recording…"}</span>
      <Skeleton className="h-56" />
    </div>
  );
}
