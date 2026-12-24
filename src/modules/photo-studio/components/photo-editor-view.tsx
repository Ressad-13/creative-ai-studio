"use client";

import Link from "next/link";
import { useRouteId } from "@/lib/route-id";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { cn } from "@/lib/cn";
import { signInWithReturn } from "@/modules/accounts/routes";
import { Notice, type NoticeState } from "@/modules/projects/components/notice";
import { SessionGate } from "@/modules/projects/components/session-gate";
import { projectRoutes } from "@/modules/projects/routes";
import type { SessionManager } from "@/services/auth/session-manager";
import { describeProjectError, type ProjectAction } from "@/services/projects/errors";
import type { ProjectsService } from "@/services/projects/projects-api";
import { mediaApiFor } from "@/services/media/session-media-api";
import type { Project } from "@/types/projects";
import type { PhotoEditSnapshot, SessionErrorAction } from "../model/edit-session";
import { photoRoutes } from "../routes";
import { findPhotoTool, photoTools } from "../tools/registry";
import type { PhotoToolProps } from "../tools/types";
import { usePhotoSession } from "../use-photo-session";
import { useSourceImage, type SourceImageState } from "../use-source-image";
import { ExportDialog } from "./export-dialog";
import { describeHistoryEntry, HistoryList } from "./history-list";
import { PhotoIcon } from "./photo-icons";
import { PhotoViewer } from "./photo-viewer";
import { SourcePicker } from "./source-picker";

/** /photo-studio/[projectId]: the photo editor of one photo project. */
export function PhotoEditorView() {
  const projectId = useRouteId("projectId");
  return (
    <div className="mx-auto flex w-full max-w-7xl animate-fade-in flex-col gap-4 px-3 py-4 sm:px-6 sm:py-6 lg:px-8">
      <Link href={photoRoutes.list} className="-my-2 inline-flex min-h-11 items-center gap-2 self-start text-sm text-fg-muted hover:text-fg">
        <Icon name="arrowLeft" size={16} />
        All photo projects
      </Link>
      <SessionGate returnPath={photoRoutes.editor(projectId)}>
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
        <span className="sr-only">Loading the photo project…</span>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-[52dvh]" />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="flex flex-col items-start gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">{state.notFound ? "Project not found" : "Photo Studio"}</h1>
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
          <ButtonLink href={photoRoutes.list} variant="secondary">
            Back to photo projects
          </ButtonLink>
        </div>
      </div>
    );
  }
  const { project } = state;
  if (project.kind !== "photo") {
    return (
      <div className="flex flex-col items-start gap-4">
        <h1 className="text-2xl font-semibold tracking-tight break-words text-fg">{project.name}</h1>
        <Alert tone="info" title="Not a photo project">
          The Photo Studio edits photo projects only. This project can be managed from Projects.
        </Alert>
        <ButtonLink href={projectRoutes.detail(project.id)} variant="secondary">
          Open in Projects
        </ButtonLink>
      </div>
    );
  }
  return <PhotoEditor project={project} service={service} manager={manager} />;
}

const errorActions: Record<SessionErrorAction, ProjectAction> = {
  load: "photo_state",
  refresh: "photo_state",
  edit: "photo_edit",
  undo: "undo",
  redo: "redo",
};

function noticeOf(snapshot: PhotoEditSnapshot): (NoticeState & { sessionEnded?: boolean }) | null {
  if (snapshot.error) {
    const described = describeProjectError(snapshot.error.error, errorActions[snapshot.error.action]);
    const titles: Record<SessionErrorAction, string> = {
      load: "The photo could not be loaded",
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
        title: "This photo changed in another tab or on another device",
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

function PhotoEditor({ project, service, manager }: { project: Project; service: ProjectsService; manager: SessionManager }) {
  const api = useMemo(() => mediaApiFor(manager), [manager]);
  const { session, snapshot } = usePhotoSession(service, project.id);
  const [toolId, setToolId] = useState(photoTools[0].id);
  // ?tool=grade (from the Color Grading page) opens that tool once.
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("tool");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (requested && photoTools.some((entry) => entry.id === requested)) setToolId(requested);
  }, []);
  const [before, setBefore] = useState(false);
  const [picking, setPicking] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [toolUi, setToolUiState] = useState<Record<string, unknown>>({});
  const [imageAttempt, setImageAttempt] = useState(0);
  const source = useSourceImage(api, snapshot.state.sourceMediaId, imageAttempt);
  const readOnly = project.deleted_at !== null;
  const ready = snapshot.status === "ready";
  const historyBusy = snapshot.history.busy !== null;
  const tool = findPhotoTool(toolId);
  const imageReady = source.status === "ready";
  const editingDisabled = readOnly || !ready || historyBusy || !imageReady;

  // Cmd/Ctrl+Z undo, Shift+Cmd/Ctrl+Z (or Ctrl+Y) redo, "\" before/after.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextField(event.target) || event.altKey) return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && (key === "z" || key === "y")) {
        event.preventDefault();
        if (readOnly) return;
        if (key === "y" || event.shiftKey) void session.redo();
        else void session.undo();
      } else if (key === "\\" && !event.metaKey && !event.ctrlKey) {
        setBefore((value) => !value);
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

  const toolProps: PhotoToolProps = {
    state: snapshot.state,
    source: imageReady ? { width: source.decoded.width, height: source.decoded.height } : null,
    disabled: editingDisabled,
    preview: (state) => session.preview(state),
    commit: (state) => void session.commit(state),
    cancelPreview: () => session.cancelPreview(),
    commitOperations: (operations) => session.commitOperations(operations),
    toolUi,
    setToolUi: (patch) => setToolUiState((current) => ({ ...current, ...patch })),
  };
  const notice = noticeOf(snapshot);
  const showPicker = ready && !readOnly && (picking || !snapshot.state.sourceMediaId);
  const mode = before ? "before" : tool.viewer;
  const Overlay = tool.Overlay;

  return (
    <>
      <header className="flex flex-col gap-1">
        <p className="text-xs font-medium tracking-[0.08em] text-accent uppercase">Photo Studio</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-xl font-semibold tracking-tight break-words text-fg sm:text-2xl">{project.name}</h1>
          {readOnly && <Pill tone="warning">In trash</Pill>}
          <span role="status" aria-live="polite" className="text-sm text-fg-muted" data-testid="save-status">
            {!ready ? "" : snapshot.saving ? "Saving…" : snapshot.previewing ? "Editing…" : "All changes saved"}
          </span>
        </div>
      </header>

      {readOnly && (
        <Alert tone="warning" title="This project is in the trash">
          Restore it from <Link href={projectRoutes.list} className="underline">Projects</Link> to edit the photo. The edits are shown read-only.
        </Alert>
      )}

      <div role="toolbar" aria-label="Editor" className="flex flex-wrap items-center gap-2">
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
        <Button
          variant="secondary"
          aria-pressed={before}
          aria-keyshortcuts="\"
          disabled={!imageReady}
          className="aria-pressed:border-accent aria-pressed:text-accent"
          onClick={() => setBefore((value) => !value)}
        >
          <PhotoIcon name="compare" size={18} />
          Before / after
        </Button>
        <Button variant="secondary" disabled={!imageReady || !ready} onClick={() => setExporting(true)}>
          <PhotoIcon name="download" size={18} />
          Export
        </Button>
        {ready && !readOnly && snapshot.state.sourceMediaId && !picking && (
          <Button variant="ghost" disabled={historyBusy} onClick={() => setPicking(true)}>
            <Icon name="photo" size={18} />
            Change photo
          </Button>
        )}
      </div>

      {imageReady && exporting && (
        <ExportDialog
          open={exporting}
          onClose={() => setExporting(false)}
          api={api}
          projectId={project.id}
          projectName={project.name}
          decoded={source.decoded}
          state={snapshot.state}
        />
      )}

      <Notice notice={notice} />
      {notice?.sessionEnded && (
        <ButtonLink href={signInWithReturn(photoRoutes.editor(project.id))} variant="secondary" className="self-start">
          Sign in again
        </ButtonLink>
      )}

      {snapshot.status === "loading" ? (
        <div role="status" aria-live="polite">
          <span className="sr-only">Loading the edits…</span>
          <Skeleton className="h-[52dvh]" />
        </div>
      ) : snapshot.status === "error" ? (
        <Button variant="secondary" className="self-start" onClick={() => void session.load()}>
          Try again
        </Button>
      ) : showPicker ? (
        <SourcePicker
          api={api}
          projectId={project.id}
          currentMediaId={snapshot.state.sourceMediaId}
          disabled={historyBusy}
          onCancel={snapshot.state.sourceMediaId ? () => setPicking(false) : undefined}
          onChoose={(media) => {
            setPicking(false);
            if (media.id === snapshot.state.sourceMediaId) return;
            session.commit({ ...snapshot.state, sourceMediaId: media.id });
            void session.flush();
          }}
        />
      ) : (
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0">
            <SourceView
              source={source}
              onRetry={() => setImageAttempt((value) => value + 1)}
              onChange={readOnly ? undefined : () => setPicking(true)}
              render={(decoded) => (
                <PhotoViewer
                  decoded={decoded}
                  state={snapshot.state}
                  mode={mode}
                  fast={snapshot.previewing}
                  overlay={Overlay && mode === tool.viewer ? (frame) => <Overlay {...toolProps} frame={frame} /> : undefined}
                  maskOverlay={tool.maskOverlay?.(toolProps) ?? null}
                />
              )}
            />
          </div>
          <aside className="flex min-w-0 flex-col gap-4">
            <div role="tablist" aria-label="Tools" className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-surface p-1">
              {photoTools.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  id={`tool-tab-${entry.id}`}
                  aria-selected={entry.id === tool.id}
                  aria-controls={`tool-panel-${entry.id}`}
                  tabIndex={entry.id === tool.id ? 0 : -1}
                  onClick={() => setToolId(entry.id)}
                  onKeyDown={(event) => {
                    const index = photoTools.findIndex((item) => item.id === tool.id);
                    const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : null;
                    if (next === null) return;
                    event.preventDefault();
                    const target = photoTools[(next + photoTools.length) % photoTools.length];
                    setToolId(target.id);
                    document.getElementById(`tool-tab-${target.id}`)?.focus();
                  }}
                  className={cn(
                    "flex min-h-11 items-center justify-center gap-2 rounded-md px-2 text-sm font-medium text-fg-muted hover:text-fg",
                    "aria-selected:bg-surface-raised aria-selected:text-fg",
                  )}
                >
                  <PhotoIcon name={entry.icon} size={18} />
                  {entry.label}
                </button>
              ))}
            </div>
            <div
              role="tabpanel"
              id={`tool-panel-${tool.id}`}
              aria-labelledby={`tool-tab-${tool.id}`}
              className="rounded-lg border border-line bg-surface p-4"
            >
              <tool.Panel {...toolProps} />
            </div>
            <section aria-labelledby="history-title" className="rounded-lg border border-line bg-surface p-4">
              <h2 id="history-title" className="mb-2 text-sm font-semibold text-fg">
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
  source: SourceImageState;
  onRetry: () => void;
  onChange?: () => void;
  render: (decoded: Extract<SourceImageState, { status: "ready" }>["decoded"]) => ReactNode;
}) {
  if (source.status === "ready") return <>{render(source.decoded)}</>;
  if (source.status === "error") {
    const heic = /hei[cf]/i.test(source.contentType ?? "");
    const messages = {
      network: { title: "The photo could not be downloaded", text: "Check your connection and try again. The original is kept unchanged." },
      missing: { title: "The photo is no longer in your library", text: "It was deleted from the media library. Choose another photo; your edits are kept." },
      decode: {
        title: "This browser cannot display this photo",
        text: heic
          ? "HEIC photos can be shown only by browsers that decode HEIC (such as Safari). Open the project in such a browser, or choose another photo. The original is kept unchanged."
          : "The file could not be decoded here. Try another browser or choose another photo. The original is kept unchanged.",
      },
    } as const;
    const message = messages[source.reason];
    return (
      <div className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface p-4" data-testid="source-error">
        <Alert tone={source.reason === "decode" ? "warning" : "danger"} title={message.title}>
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
              Choose another photo
            </Button>
          )}
        </div>
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">Loading the photo…</span>
      <Skeleton className="h-[52dvh]" />
    </div>
  );
}
