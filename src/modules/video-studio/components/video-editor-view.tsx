"use client";

import Link from "next/link";
import { useRouteId } from "@/lib/route-id";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pill } from "@/components/ui/pill";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { signInWithReturn } from "@/modules/accounts/routes";
import { EditorNotice, type NoticeState } from "@/modules/projects/components/notice";
import { SessionGate } from "@/modules/projects/components/session-gate";
import { projectRoutes } from "@/modules/projects/routes";
import type { SessionManager } from "@/services/auth/session-manager";
import { mediaApiFor } from "@/services/media/session-media-api";
import { describeProjectError, type ProjectAction } from "@/services/projects/errors";
import type { ProjectsService } from "@/services/projects/projects-api";
import type { Media } from "@/types/media";
import type { ImportItem } from "../model/subtitles";
import type { Project } from "@/types/projects";
import { MediaSources, type MediaProblem, type MediaSourceInfo } from "../media-sources";
import type { SessionErrorAction, VideoEditSnapshot } from "../model/edit-session";
import {
  clipAdd,
  clipEffects,
  clipLook,
  clipKeyframes,
  clipMove,
  clipRemove,
  clipSplit,
  clipTransition,
  clipTrim,
  clipVolume,
  subtitlesImport,
  textAdd,
  textRemove,
  textUpdate,
  trackSet,
} from "../model/operations";
import { isPictureClip } from "../model/compose";
import {
  clampMove,
  clipEnd,
  clipMediaKind,
  clipSpan,
  findText,
  TRACK_COUNT,
  type TextLayer,
  clipLength,
  DEFAULT_ZOOM_INDEX,
  describeDuration,
  displayEnd,
  findClip,
  formatTimecode,
  GAIN_DB_MAX,
  GAIN_DB_MIN,
  placeNewClip,
  splitPoint,
  timelineDuration,
  trimEndTo,
  trackLabel,
  trackName,
  trimStartTo,
  ZOOM_LEVELS,
  type TimelineClip,
  type TrimValues,
} from "../model/timeline";
import { videoRoutes } from "../routes";
import { useTimelinePlayer } from "../use-timeline-player";
import { useVideoSession } from "../use-video-session";
import { ClipPicker } from "./clip-picker";
import { VideoHistoryList, describeVideoHistoryEntry } from "./history-list";
import { ExportPanel, SubtitlesPanel } from "./io-panels";
import { AiToolsNote, ClipFxPanel, TextInspector, TrackInspector } from "./panels";
import { TimelineView } from "./timeline-view";
import { VideoIcon } from "./video-icons";

/** /video-studio/[projectId]: the timeline editor of one video (or mixed) project. */
export function VideoEditorView() {
  const projectId = useRouteId("projectId");
  return (
    // No animation class here: a transform on an ancestor would break the full-screen (fixed) editor.
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
      <SessionGate returnPath={videoRoutes.editor(projectId)}>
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
        <span className="sr-only">Loading the video project…</span>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="aspect-video max-h-[50dvh]" />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="flex flex-col items-start gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">{state.notFound ? "Project not found" : "Video Studio"}</h1>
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
          <ButtonLink href={videoRoutes.list} variant="secondary">
            Back to video projects
          </ButtonLink>
        </div>
      </div>
    );
  }
  const { project } = state;
  if (project.kind !== "video" && project.kind !== "mixed") {
    return (
      <div className="flex flex-col items-start gap-4">
        <h1 className="text-2xl font-semibold tracking-tight break-words text-fg">{project.name}</h1>
        <Alert tone="info" title="Not a video project">
          The Video Studio edits video and mixed projects only. This project can be managed from Projects.
        </Alert>
        <ButtonLink href={projectRoutes.detail(project.id)} variant="secondary">
          Open in Projects
        </ButtonLink>
      </div>
    );
  }
  return <VideoEditor project={project} service={service} manager={manager} />;
}

const errorActions: Record<SessionErrorAction, ProjectAction> = {
  load: "video_state",
  refresh: "video_state",
  edit: "video_edit",
  undo: "undo",
  redo: "redo",
};

function noticeOf(snapshot: VideoEditSnapshot): (NoticeState & { sessionEnded?: boolean }) | null {
  if (snapshot.error) {
    const described = describeProjectError(snapshot.error.error, errorActions[snapshot.error.action]);
    const titles: Record<SessionErrorAction, string> = {
      load: "The timeline could not be loaded",
      refresh: "The latest timeline could not be loaded",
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
        title: "This timeline changed in another tab or on another device",
        text: notice.rebased ? "The latest timeline was loaded and your edit was applied on top of it." : "The latest timeline was loaded. Check it and try again.",
      };
    case "undone":
      return { tone: "success", title: "Undone", text: describeVideoHistoryEntry(notice.operation) };
    case "redone":
      return { tone: "success", title: "Redone", text: describeVideoHistoryEntry(notice.operation) };
  }
}

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return target instanceof HTMLInputElement && !["range", "checkbox", "radio", "button", "file"].includes(target.type);
}

const isActivatable = (target: EventTarget | null) =>
  target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement || (target instanceof HTMLInputElement && target.type !== "range");

const problemTexts: Record<MediaProblem, { title: string; text: (info: MediaSourceInfo) => string }> = {
  decode: {
    title: "This browser cannot play this clip",
    text: (info) =>
      /quicktime|hevc|h265/i.test(info.media?.content_type ?? "") || /\.(mov|hevc)$/i.test(info.media?.filename ?? "")
        ? "It may use HEVC (H.265), the format of many iPhone videos, which Safari plays but not every browser does. Open the project in Safari, or use another clip. The original file is kept unchanged."
        : "Its format or codec cannot be decoded here. Try another browser, or use another clip. The original file is kept unchanged.",
  },
  network: { title: "This clip could not be downloaded", text: () => "Check your connection and try again. The original file is kept unchanged." },
  missing: { title: "This clip's video is no longer in your library", text: () => "It was deleted from the media library. Remove the clip or add another video." },
  blocked: {
    title: "Video playback is blocked by the app's security settings",
    text: () =>
      "The page's Content-Security-Policy does not allow videos from the server yet, so the preview cannot play. The timeline still works and every edit is saved.",
  },
};

function VideoEditor({ project, service, manager }: { project: Project; service: ProjectsService; manager: SessionManager }) {
  const api = useMemo(() => mediaApiFor(manager), [manager]);
  const { session, snapshot } = useVideoSession(service, project.id);
  const [sources] = useState(() => new MediaSources(api));
  useEffect(() => {
    sources.activate();
    return () => sources.dispose();
  }, [sources]);
  const media = useSyncExternalStore(sources.subscribe, sources.getSnapshot, sources.getSnapshot);
  const { durations, infos } = media;
  const timeline = snapshot.timeline;
  const [selection, setSelection] = useState<{ kind: "clip" | "text" | "track"; id: string } | null>(null);
  const selectedId = selection?.kind === "clip" ? selection.id : null;
  const setSelectedId = useCallback((id: string | null) => setSelection(id ? { kind: "clip", id } : null), []);
  const selectText = useCallback((id: string | null) => setSelection(id ? { kind: "text", id } : null), []);
  const selectTrack = useCallback((track: number) => setSelection({ kind: "track", id: String(track) }), []);
  const [panel, setPanel] = useState<"edit" | "subtitles" | "export" | "history">("edit");
  const [exporting, setExporting] = useState(false);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [picking, setPicking] = useState(false);
  const [zoomIndex, setZoomIndex] = useState(DEFAULT_ZOOM_INDEX);
  const [snapping, setSnapping] = useState(true);
  const [message, setMessage] = useState<NoticeState | null>(null);

  const readOnly = project.deleted_at !== null;
  const ready = snapshot.status === "ready";
  const historyBusy = snapshot.history.busy !== null;
  const editingDisabled = readOnly || !ready || historyBusy;
  const selected = findClip(timeline, selectedId) ?? null;
  const selectedText = selection?.kind === "text" ? (findText(timeline, selection.id) ?? null) : null;
  const selectedTrack = selection?.kind === "track" ? Number(selection.id) : null;

  const mediaKey = [...new Set(timeline.clips.map((clip) => clip.mediaId))].sort().join(",");
  useEffect(() => {
    if (mediaKey) sources.ensure(mediaKey.split(","));
  }, [sources, mediaKey]);

  const hasProblem = useCallback((mediaId: string) => infos[mediaId]?.problem != null, [infos]);
  const nameOf = useCallback((mediaId: string) => infos[mediaId]?.media?.filename ?? "Media", [infos]);
  const kindOf = useCallback((clip: TimelineClip) => clipMediaKind(clip, infos[clip.mediaId]?.media?.content_type), [infos]);
  const [mediaHost, setMediaHost] = useState<HTMLDivElement | null>(null);
  const player = useTimelinePlayer({ canvas, host: mediaHost, timeline, durations, sources, problemFor: hasProblem });
  const { playheadMs } = player;

  // --- Edits -------------------------------------------------------------------

  const apply = (operation: Parameters<typeof session.apply>[0], options?: { immediate?: boolean }) => {
    if (editingDisabled) return false;
    setMessage(null);
    const applied = session.apply(operation, options);
    if (!applied) setMessage({ tone: "warning", title: "This edit is not possible", text: "The clip changed meanwhile. Nothing was sent." });
    return applied;
  };

  const addMedia = (item: Media) => {
    sources.seed(item);
    const kind = item.content_type.toLowerCase().startsWith("audio/") ? "audio" : "video";
    const placement = placeNewClip(timeline, durations, { track: selected?.track ?? (kind === "audio" ? 8 : 0), playheadMs, kind });
    const clipId = session.createId();
    setPicking(false);
    if (apply(clipAdd({ clipId, mediaId: item.id, ...placement }), { immediate: true })) {
      setSelectedId(clipId);
      setMessage({ tone: "success", title: `${item.filename} added`, text: `On ${trackName(placement.track)} at ${formatTimecode(placement.startMs)}.` });
    }
  };

  const move = (clip: TimelineClip, startMs: number, track: number) => {
    const changes: { startMs?: number; track?: number } = {};
    if (startMs !== clip.startMs) changes.startMs = startMs;
    if (track !== clip.track) changes.track = track;
    if (changes.startMs !== undefined || changes.track !== undefined) apply(clipMove(clip.clipId, changes));
  };

  const trim = (clip: TimelineClip, values: TrimValues) => apply(clipTrim(clip.clipId, values));

  const split = (clip: TimelineClip | null) => {
    if (!clip) return;
    const atMs = splitPoint(clip, playheadMs, durations);
    if (atMs === null) {
      setMessage({ tone: "info", title: "Move the playhead inside the clip to split it" });
      return;
    }
    const newClipId = session.createId();
    if (apply(clipSplit(clip.clipId, atMs, newClipId), { immediate: true })) {
      setMessage({ tone: "success", title: "Clip split", text: `Cut at ${formatTimecode(playheadMs)}. The part after the cut is selected.` });
      setSelectedId(newClipId);
    }
  };

  const remove = (clip: TimelineClip | null) => {
    if (!clip) return;
    if (apply(clipRemove(clip.clipId), { immediate: true })) {
      setSelectedId(null);
      setMessage({ tone: "success", title: "Clip removed", text: "Undo brings it back. The video stays in your media library." });
    }
  };

  const trimToPlayhead = (clip: TimelineClip | null, side: "start" | "end") => {
    if (!clip) return;
    const values = side === "start" ? trimStartTo(clip, playheadMs, durations) : trimEndTo(clip, playheadMs, durations);
    if (values.inMs === clip.inMs && values.outMs === clip.outMs) {
      setMessage({ tone: "info", title: "Move the playhead inside the clip to trim it there" });
      return;
    }
    trim(clip, values);
  };

  const addText = (kind: "title" | "subtitle") => {
    const textId = session.createId();
    const startMs = Math.max(0, Math.round(playheadMs));
    const text = kind === "title" ? "Title" : "Subtitle";
    if (apply(textAdd({ textId, kind, startMs, durationMs: 3000, text }), { immediate: true })) {
      selectText(textId);
      setPanel("edit");
      setMessage({ tone: "success", title: `${kind === "title" ? "Title" : "Subtitle"} added`, text: `At ${formatTimecode(startMs)} for 3 seconds. Edit its text in the inspector.` });
    }
  };

  const removeText = (text: TextLayer | null) => {
    if (!text) return;
    if (apply(textRemove(text.textId), { immediate: true })) {
      selectText(null);
      setMessage({ tone: "success", title: "Text removed", text: "Undo brings it back." });
    }
  };

  const importSubtitles = (batches: ImportItem[][], replace: boolean) => {
    let sent = 0;
    batches.forEach((batch, index) => {
      if (apply(subtitlesImport(batch, replace && index === 0), { immediate: true })) sent += 1;
    });
    if (replace && batches.length === 0) sent += apply(subtitlesImport([], true), { immediate: true }) ? 1 : 0;
    return sent;
  };

  // --- Keyboard ----------------------------------------------------------------

  const keyRef = useRef({ split, remove, trimToPlayhead, selected, selectedText, removeText, toggle: player.toggle });
  useEffect(() => {
    keyRef.current = { split, remove, trimToPlayhead, selected, selectedText, removeText, toggle: player.toggle };
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextField(event.target) || event.altKey) return;
      const key = event.key.toLowerCase();
      const actions = keyRef.current;
      if ((event.metaKey || event.ctrlKey) && (key === "z" || key === "y")) {
        event.preventDefault();
        if (readOnly) return;
        if (key === "y" || event.shiftKey) void session.redo();
        else void session.undo();
        return;
      }
      if (event.metaKey || event.ctrlKey) return;
      if ((key === " " && !isActivatable(event.target) && !(event.target instanceof HTMLInputElement)) || key === "k") {
        event.preventDefault();
        actions.toggle();
      } else if (actions.selected && !readOnly) {
        if (key === "s") actions.split(actions.selected);
        else if (key === "delete" || key === "backspace") {
          event.preventDefault();
          actions.remove(actions.selected);
        } else if (key === "[") actions.trimToPlayhead(actions.selected, "start");
        else if (key === "]") actions.trimToPlayhead(actions.selected, "end");
      } else if (actions.selectedText && !readOnly && (key === "delete" || key === "backspace")) {
        event.preventDefault();
        actions.removeText(actions.selectedText);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [session, readOnly]);

  useEffect(() => {
    if (!snapshot.saving) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [snapshot.saving]);

  // --- Render ------------------------------------------------------------------

  const notice = noticeOf(snapshot) ?? message;
  const sessionEnded = noticeOf(snapshot)?.sessionEnded;
  const totalMs = timelineDuration(timeline, durations);
  const shown = player.shownClip;
  const shownInfo = shown ? infos[shown.mediaId] : undefined;
  const shownProblem = shownInfo?.problem ?? null;
  const empty = timeline.clips.length === 0;
  const showPicker = ready && !readOnly && (picking || empty);

  const iconButton =
    "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-fg transition-colors hover:bg-surface-hover disabled:pointer-events-none disabled:text-fg-subtle/50 aria-pressed:bg-fg aria-pressed:text-canvas";
  const stripButton =
    "flex min-h-16 min-w-[4.5rem] flex-1 shrink-0 flex-col items-center justify-center gap-1 px-2 text-[11px] font-medium text-fg-subtle hover:text-fg disabled:pointer-events-none disabled:opacity-40";

  return (
    /*
     * Full screen on phones, like a native video editor: top bar, preview,
     * playback, timeline, the panel of the selection (scrolls), add actions at
     * the bottom. Desktop: preview and timeline on the left, panel on the right.
     */
    <div
      data-testid="video-editor"
      className="fixed inset-0 z-40 flex flex-col bg-canvas pt-[env(safe-area-inset-top)] lg:static lg:z-auto lg:-mx-8 lg:-my-6 lg:h-[calc(100dvh-var(--spacing-topbar))]"
    >
      <header className="flex shrink-0 items-center gap-1 px-2 py-1.5 lg:px-4">
        <Link href={videoRoutes.list} aria-label="All video projects" className={iconButton}>
          <Icon name="chevronLeft" size={24} />
        </Link>
        <div className="flex min-w-0 flex-1 flex-col px-1">
          <h1 className="truncate text-[15px] font-semibold text-fg">{project.name}</h1>
          <span role="status" aria-live="polite" className="truncate text-xs text-fg-subtle" data-testid="save-status">
            {!ready ? "" : snapshot.saving ? "Saving…" : "All changes saved"}
          </span>
        </div>
        {readOnly && <Pill tone="warning">In trash</Pill>}
        <div role="toolbar" aria-label="Editor" className="flex shrink-0 items-center">
          <button
            type="button"
            className={iconButton}
            aria-label={snapshot.history.busy === "undo" ? "Undoing…" : "Undo"}
            title="Undo"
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
            aria-label={snapshot.history.busy === "redo" ? "Redoing…" : "Redo"}
            title="Redo"
            disabled={readOnly || !snapshot.history.canRedo}
            aria-disabled={snapshot.history.busy === "redo" || undefined}
            aria-keyshortcuts="Shift+Control+Z Shift+Meta+Z"
            onClick={() => void session.redo()}
          >
            <Icon name="redo" size={21} />
          </button>
          <Button variant="accent" size="sm" className="ml-1 h-11 px-4" disabled={!ready || empty} onClick={() => setPanel("export")}>
            Export
          </Button>
        </div>
      </header>

      {(readOnly || notice || sessionEnded) && (
        <div className="flex shrink-0 flex-col gap-2 px-3 pb-2 lg:px-4">
          {readOnly && (
            <Alert tone="warning" title="This project is in the trash">
              Restore it from <Link href={projectRoutes.list} className="underline">Projects</Link> to edit the timeline. It is shown read-only.
            </Alert>
          )}
          <EditorNotice notice={notice} />
          {sessionEnded && (
            <ButtonLink href={signInWithReturn(videoRoutes.editor(project.id))} variant="secondary" className="self-start">
              Sign in again
            </ButtonLink>
          )}
        </div>
      )}

      {snapshot.status === "loading" ? (
        <div role="status" aria-live="polite" className="p-3">
          <span className="sr-only">Loading the timeline…</span>
          <Skeleton className="aspect-video max-h-[50dvh]" />
        </div>
      ) : snapshot.status === "error" ? (
        <div className="p-4">
          <Button variant="secondary" onClick={() => void session.load()}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_23rem] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-x-4 lg:px-4 lg:pb-4">
            {!empty && (
              <section aria-label="Preview" className="flex shrink-0 flex-col lg:col-start-1 lg:row-start-1">
                <div className="relative mx-auto aspect-video w-full max-h-[34dvh] overflow-hidden bg-black lg:max-h-[36dvh] lg:rounded-2xl">
                  <canvas
                    ref={setCanvas}
                    width={1280}
                    height={720}
                    role="img"
                    aria-label="Timeline preview"
                    data-testid="preview-canvas"
                    className="h-full w-full object-contain"
                  />
                  <div ref={setMediaHost} hidden data-testid="preview-media" />
                  {shown && shownProblem && shownInfo && (
                    <div className="absolute inset-0 flex items-center justify-center overflow-y-auto p-3" data-testid="clip-problem">
                      <div className="flex max-w-md flex-col items-start gap-2">
                        <Alert tone={shownProblem === "network" || shownProblem === "missing" ? "danger" : "warning"} title={problemTexts[shownProblem].title}>
                          {problemTexts[shownProblem].text(shownInfo)}
                        </Alert>
                        {shownProblem === "network" && (
                          <Button variant="secondary" size="sm" onClick={() => void sources.retry(shown.mediaId)}>
                            Try again
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                  {!shown && timeline.texts.every((text) => playheadMs < text.startMs || playheadMs >= text.startMs + text.durationMs) && (
                    <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-fg-subtle" data-testid="preview-gap">
                      No clip at the playhead
                    </p>
                  )}
                  {player.buffering && (
                    <p role="status" className="absolute top-2 left-2 rounded bg-black/70 px-2 py-1 text-xs text-white">
                      Loading…
                    </p>
                  )}
                </div>
                {media.blockedByPolicy && !shownProblem && (
                  <Alert tone="warning" title={problemTexts.blocked.title}>
                    {problemTexts.blocked.text(shownInfo ?? { media: null, url: null, durationMs: null, problem: null, loading: false })}
                  </Alert>
                )}
                <div role="group" aria-label="Playback" className="flex items-center gap-1 px-3 py-1.5 lg:px-0">
                  <button type="button" className={iconButton} aria-label="Go to start" onClick={() => player.seek(0)}>
                    <VideoIcon name="toStart" size={20} />
                  </button>
                  <button
                    type="button"
                    className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-fg text-canvas"
                    aria-label={player.playing ? "Pause" : "Play"}
                    aria-keyshortcuts="Space K"
                    onClick={player.toggle}
                  >
                    <Icon name={player.playing ? "pause" : "play"} size={20} />
                  </button>
                  <span className="ml-2 text-sm text-fg tabular-nums" data-testid="timecode">
                    {formatTimecode(playheadMs)}
                    <span className="text-fg-subtle"> / {totalMs === null ? `${formatTimecode(displayEnd(timeline, durations))}+` : formatTimecode(totalMs)}</span>
                  </span>
                </div>
              </section>
            )}

            {!empty && (
              <section aria-label="Timeline" className="flex shrink-0 flex-col border-t border-line lg:col-start-1 lg:row-start-2 lg:min-h-0 lg:overflow-y-auto lg:border-t-0">
                <div role="toolbar" aria-label="Timeline tools" className="flex items-center gap-1 px-2 lg:px-0">
                  <button type="button" className={iconButton} aria-label="Zoom out" disabled={zoomIndex === 0} onClick={() => setZoomIndex((value) => Math.max(0, value - 1))}>
                    <VideoIcon name="zoomOut" size={20} />
                  </button>
                  <button
                    type="button"
                    className={iconButton}
                    aria-label="Zoom in"
                    disabled={zoomIndex === ZOOM_LEVELS.length - 1}
                    onClick={() => setZoomIndex((value) => Math.min(ZOOM_LEVELS.length - 1, value + 1))}
                  >
                    <VideoIcon name="zoomIn" size={20} />
                  </button>
                  <button type="button" className={iconButton} aria-label="Snap" title="Snap" aria-pressed={snapping} onClick={() => setSnapping((value) => !value)}>
                    <VideoIcon name="magnet" size={20} />
                  </button>
                  <button
                    type="button"
                    className={iconButton}
                    aria-label="Split"
                    title="Split"
                    disabled={editingDisabled || !selected}
                    aria-keyshortcuts="S"
                    onClick={() => split(selected)}
                  >
                    <VideoIcon name="split" size={20} />
                  </button>
                </div>
                <TimelineView
                  timeline={timeline}
                  durations={durations}
                  nameOf={nameOf}
                  kindOf={kindOf}
                  selectedTrack={selectedTrack}
                  onSelectTrack={selectTrack}
                  selectedTextId={selectedText?.textId ?? null}
                  onSelectText={selectText}
                  onMoveText={(text, startMs) => apply(textUpdate(text.textId, { startMs }))}
                  hasProblem={hasProblem}
                  selectedId={selected?.clipId ?? null}
                  onSelect={setSelectedId}
                  playheadMs={playheadMs}
                  onSeek={player.seek}
                  follow={player.playing}
                  pxPerSecond={ZOOM_LEVELS[zoomIndex]}
                  snapping={snapping}
                  disabled={editingDisabled || exporting}
                  onMove={move}
                  onTrim={trim}
                />
              </section>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-line px-4 py-3 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:rounded-2xl lg:border">
              {showPicker && (
                <ClipPicker api={api} projectId={project.id} disabled={historyBusy} onChoose={addMedia} onCancel={empty ? undefined : () => setPicking(false)} />
              )}
              {!empty && (
                <div className="flex flex-col gap-4">
                <SegmentedControl
                  label="Side panel"
                  value={panel === "history" ? "edit" : panel}
                  options={[
                    { value: "edit", label: "Edit" },
                    { value: "subtitles", label: "Subtitles" },
                    { value: "export", label: "Export" },
                  ]}
                  onValueChange={(value) => setPanel(value)}
                />
                {panel === "subtitles" && (
                  <section aria-labelledby="subtitles-title" className="border-t border-line pt-4 first:border-t-0 first:pt-0">
                    <h2 id="subtitles-title" className="mb-2 text-sm font-semibold text-fg">
                      Subtitles
                    </h2>
                    <SubtitlesPanel timeline={timeline} projectName={project.name} disabled={editingDisabled} newId={() => session.createId()} onImport={importSubtitles} />
                  </section>
                )}
                {panel === "export" && (
                  <section aria-labelledby="export-title" className="border-t border-line pt-4 first:border-t-0 first:pt-0">
                    <h2 id="export-title" className="mb-2 text-sm font-semibold text-fg">
                      Export
                    </h2>
                    <ExportPanel
                      timeline={timeline}
                      durations={durations}
                      projectId={project.id}
                      projectName={project.name}
                      api={api}
                      urlFor={(id) => sources.urlFor(id)}
                      problemFor={hasProblem}
                      onBusy={(busy) => {
                        setExporting(busy);
                        if (busy) player.pause();
                      }}
                    />
                  </section>
                )}
                {panel !== "subtitles" && panel !== "export" && (
                <section aria-labelledby="clip-title" className="border-t border-line pt-4 first:border-t-0 first:pt-0">
                  <h2 id="clip-title" className="mb-2 text-sm font-semibold text-fg">
                    {selected ? "Selected clip" : selectedText ? "Selected text" : selectedTrack !== null ? "Track" : "Clip"}
                  </h2>
                  {selected ? (
                    <div className="flex flex-col gap-5">
                      <ClipInspector
                        clip={selected}
                        info={infos[selected.mediaId]}
                        durations={durations}
                        disabled={editingDisabled}
                        canSplit={splitPoint(selected, playheadMs, durations) !== null}
                        onSplit={() => split(selected)}
                        onRemove={() => remove(selected)}
                        onMove={(startMs, track) => {
                          const target = clampMove(selected, durations, startMs, track, kindOf(selected));
                          move(selected, target.startMs, target.track);
                        }}
                        onToPlayhead={() => move(selected, clampMove(selected, durations, playheadMs, selected.track, kindOf(selected)).startMs, selected.track)}
                        onTrimToPlayhead={(side) => trimToPlayhead(selected, side)}
                        onVolume={(changes) => apply(clipVolume(selected.clipId, changes))}
                      />
                      <ClipFxPanel
                        clip={selected}
                        picture={kindOf(selected) === "video" && isPictureClip(timeline, { ...selected, mediaKind: kindOf(selected) })}
                        localMs={playheadMs - selected.startMs}
                        playheadInside={(() => {
                          const span = clipSpan(selected, durations);
                          return playheadMs >= span.start && playheadMs <= span.end;
                        })()}
                        disabled={editingDisabled}
                        onTransition={(edge, kind, durationMs) => apply(clipTransition(selected.clipId, edge, kind, durationMs))}
                        onEffects={(grade) => apply(clipEffects(selected.clipId, grade))}
                        onLook={(look) => apply(clipLook(selected.clipId, look))}
                        onKeyframes={(property, keyframes) => apply(clipKeyframes(selected.clipId, property, keyframes))}
                      />
                    </div>
                  ) : selectedText ? (
                    <TextInspector
                      key={selectedText.textId}
                      text={selectedText}
                      playheadMs={playheadMs}
                      disabled={editingDisabled}
                      onUpdate={(changes) => apply(textUpdate(selectedText.textId, changes))}
                      onRemove={() => removeText(selectedText)}
                    />
                  ) : selectedTrack !== null && timeline.tracks[selectedTrack] ? (
                    <TrackInspector
                      track={timeline.tracks[selectedTrack]}
                      clipCount={timeline.clips.filter((clip) => clip.track === selectedTrack).length}
                      disabled={editingDisabled}
                      onChange={(changes) => apply(trackSet(selectedTrack, changes))}
                    />
                  ) : (
                    <p className="text-sm text-fg-muted">
                      Select a clip on the timeline to move, trim, split, change its volume, transitions, colour or animation; a text to edit it; a track label
                      (V1, A1…) for the track&apos;s volume, mute and visibility.
                    </p>
                  )}
                </section>
                )}
                <AiToolsNote />
                <section aria-labelledby="history-title" className="border-t border-line pt-4 first:border-t-0 first:pt-0">
                  <h2 id="history-title" className="mb-2 text-sm font-semibold text-fg">
                    History
                  </h2>
                  <VideoHistoryList items={snapshot.recent} head={snapshot.headSequence} />
                </section>
                  <p className="text-xs text-fg-subtle">
                    The preview and the export are made in your browser: the server never decodes or re-encodes your media, and the originals are never changed.
                  </p>
                </div>
              )}
            </div>
          </div>

          {ready && !readOnly && (
            <div
              role="toolbar"
              aria-label="Add to the video"
              className="flex shrink-0 overflow-x-auto border-t border-line px-1 pb-[env(safe-area-inset-bottom)] [scrollbar-width:none] lg:justify-center"
            >
              {!empty && !picking && (
                <button type="button" className={stripButton} disabled={historyBusy} onClick={() => setPicking(true)}>
                  <Icon name="plus" size={22} />
                  Add clip
                </button>
              )}
              <button type="button" className={stripButton} disabled={historyBusy} data-testid="add-title" aria-label="Add title" onClick={() => addText("title")}>
                <VideoIcon name="text" size={22} />
                Title
              </button>
              <button type="button" className={stripButton} disabled={historyBusy} data-testid="add-subtitle" aria-label="Add subtitle" onClick={() => addText("subtitle")}>
                <VideoIcon name="subtitle" size={22} />
                Subtitle
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ClipInspector({
  clip,
  info,
  durations,
  disabled,
  canSplit,
  onSplit,
  onRemove,
  onMove,
  onToPlayhead,
  onTrimToPlayhead,
  onVolume,
}: {
  clip: TimelineClip;
  info: MediaSourceInfo | undefined;
  durations: Parameters<typeof clipLength>[1];
  disabled: boolean;
  canSplit: boolean;
  onSplit: () => void;
  onRemove: () => void;
  onMove: (startMs: number, track: number) => void;
  onToPlayhead: () => void;
  onTrimToPlayhead: (side: "start" | "end") => void;
  onVolume: (changes: { gainDb?: number; muted?: boolean }) => void;
}) {
  const length = clipLength(clip, durations);
  const end = clipEnd(clip, durations);
  const step = 100;
  return (
    <div className="flex flex-col gap-3" data-testid="clip-inspector">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-fg">{info?.media?.filename ?? "Video"}</p>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-fg-muted tabular-nums">
          <dt>Track</dt>
          <dd data-testid="clip-track">{trackLabel(clip.track)}</dd>
          <dt>Start</dt>
          <dd data-testid="clip-start">{formatTimecode(clip.startMs)}</dd>
          <dt>Length</dt>
          <dd data-testid="clip-length">{length === null ? "Unknown until the video loads" : `${formatTimecode(length)} (${describeDuration(length)})`}</dd>
          <dt>Source</dt>
          <dd>
            {formatTimecode(clip.inMs)} – {clip.outMs === null ? (end === null ? "end" : `end (${formatTimecode(clip.inMs + (length ?? 0))})`) : formatTimecode(clip.outMs)}
          </dd>
        </dl>
      </div>

      <div className="grid grid-cols-4 gap-2">
        <Button variant="secondary" size="icon" aria-label="Move earlier" disabled={disabled || clip.startMs === 0} onClick={() => onMove(clip.startMs - step, clip.track)}>
          <VideoIcon name="nudgeLeft" size={18} />
        </Button>
        <Button variant="secondary" size="icon" aria-label="Move later" disabled={disabled} onClick={() => onMove(clip.startMs + step, clip.track)}>
          <VideoIcon name="nudgeRight" size={18} />
        </Button>
        <Button variant="secondary" size="icon" aria-label="Move to the track above" disabled={disabled || clip.track === 0} onClick={() => onMove(clip.startMs, clip.track - 1)}>
          <VideoIcon name="trackUp" size={18} />
        </Button>
        <Button variant="secondary" size="icon" aria-label="Move to the track below" disabled={disabled || clip.track === TRACK_COUNT - 1} onClick={() => onMove(clip.startMs, clip.track + 1)}>
          <VideoIcon name="trackDown" size={18} />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={disabled} onClick={onToPlayhead}>
          Start at playhead
        </Button>
        <Button variant="secondary" disabled={disabled || !canSplit} aria-keyshortcuts="S" onClick={onSplit}>
          <VideoIcon name="split" size={18} />
          Split here
        </Button>
        <Button variant="secondary" disabled={disabled} aria-keyshortcuts="[" onClick={() => onTrimToPlayhead("start")}>
          <VideoIcon name="trimStart" size={18} />
          Trim start
        </Button>
        <Button variant="secondary" disabled={disabled} aria-keyshortcuts="]" onClick={() => onTrimToPlayhead("end")}>
          <VideoIcon name="trimEnd" size={18} />
          Trim end
        </Button>
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`gain-${clip.clipId}`} className="text-sm text-fg">
            Volume
          </label>
          <span className="font-mono text-xs text-fg-muted tabular-nums" data-testid="clip-gain">
            {clip.gainDb > 0 ? "+" : ""}
            {clip.gainDb.toFixed(1)} dB
          </span>
        </div>
        <input
          id={`gain-${clip.clipId}`}
          type="range"
          min={GAIN_DB_MIN}
          max={GAIN_DB_MAX}
          step={0.5}
          value={clip.gainDb}
          disabled={disabled}
          aria-valuetext={`${clip.gainDb.toFixed(1)} decibels`}
          className="h-11 w-full accent-[var(--accent)]"
          onChange={(event) => onVolume({ gainDb: Number(event.currentTarget.value) })}
        />
        {clip.gainDb > 0 && <p className="text-xs text-fg-subtle">Boosts above 0 dB are saved; the browser preview plays them at the original level.</p>}
        <Button variant="secondary" aria-pressed={clip.muted} disabled={disabled} className="aria-pressed:border-accent aria-pressed:text-accent" onClick={() => onVolume({ muted: !clip.muted })}>
          <VideoIcon name={clip.muted ? "mute" : "volume"} size={18} />
          {clip.muted ? "Muted" : "Mute"}
        </Button>
      </div>

      <Button variant="dangerOutline" disabled={disabled} aria-keyshortcuts="Delete" onClick={onRemove}>
        <Icon name="trash" size={18} />
        Remove clip
      </Button>
    </div>
  );
}

