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
import { EditorNotice, type NoticeState } from "@/modules/projects/components/notice";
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
    // No animation class here: a transform on an ancestor would break the full-screen (fixed) editor.
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
      <SessionGate returnPath={photoRoutes.editor(projectId)}>
        {(service) => <ProjectLoader key={projectId} projectId={projectId} service={service} />}
      </SessionGate>
    </div>
  );
}

function BackLink() {
  return (
    <Link href={photoRoutes.list} className="-my-2 inline-flex min-h-11 items-center gap-2 self-start text-sm text-fg-muted hover:text-fg">
      <Icon name="arrowLeft" size={16} />
      Tous les projets photo
    </Link>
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
        <BackLink />
        <span className="sr-only">Chargement du projet photo…</span>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-[52dvh]" />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="flex flex-col items-start gap-4">
        <BackLink />
        <h1 className="text-2xl font-semibold tracking-tight text-fg">{state.notFound ? "Projet introuvable" : "Studio photo"}</h1>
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
          <ButtonLink href={photoRoutes.list} variant="secondary">
            Retour aux projets photo
          </ButtonLink>
        </div>
      </div>
    );
  }
  const { project } = state;
  if (project.kind !== "photo") {
    return (
      <div className="flex flex-col items-start gap-4">
        <BackLink />
        <h1 className="text-2xl font-semibold tracking-tight break-words text-fg">{project.name}</h1>
        <Alert tone="info" title="Ce n'est pas un projet photo">
          Le studio photo ne modifie que les projets photo. Ce projet se gère depuis Projets.
        </Alert>
        <ButtonLink href={projectRoutes.detail(project.id)} variant="secondary">
          Ouvrir dans Projets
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
      load: "La photo n'a pas pu être chargée",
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
        title: "Cette photo a changé dans un autre onglet ou sur un autre appareil",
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

  const iconButton =
    "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-fg transition-colors hover:bg-surface-hover disabled:pointer-events-none disabled:text-fg-subtle/50";

  return (
    /*
     * Full screen on phones (over the top bar, like a native editor): top bar,
     * photo filling the free height, the active tool's controls, tool strip.
     * Desktop: photo on the left, tools in a scrolling column on the right.
     */
    <div
      data-testid="photo-editor"
      className="fixed inset-0 z-40 flex flex-col bg-canvas pt-[env(safe-area-inset-top)] lg:static lg:z-auto lg:-mx-8 lg:-my-6 lg:h-[calc(100dvh-var(--spacing-topbar))]"
    >
      <header className="flex shrink-0 items-center gap-1 px-2 py-1.5 lg:px-4">
        <Link href={photoRoutes.list} aria-label="Tous les projets photo" className={iconButton}>
          <Icon name="chevronLeft" size={24} />
        </Link>
        <div className="flex min-w-0 flex-1 flex-col px-1">
          <h1 className="truncate text-[15px] font-semibold text-fg">{project.name}</h1>
          <span role="status" aria-live="polite" className="truncate text-xs text-fg-subtle" data-testid="save-status">
            {!ready ? "" : snapshot.saving ? "Enregistrement…" : snapshot.previewing ? "Modification…" : "Tout est enregistré"}
          </span>
        </div>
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
          <button
            type="button"
            className={cn(iconButton, "aria-pressed:bg-fg aria-pressed:text-canvas")}
            aria-label="Avant / après"
            title="Avant / après"
            aria-pressed={before}
            aria-keyshortcuts="\"
            disabled={!imageReady}
            onClick={() => setBefore((value) => !value)}
          >
            <PhotoIcon name="compare" size={20} />
          </button>
          <Button variant="accent" size="sm" className="ml-1 h-11 px-4" disabled={!imageReady || !ready} onClick={() => setExporting(true)}>
            Exporter
          </Button>
        </div>
      </header>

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

      {(readOnly || notice) && (
        <div className="flex shrink-0 flex-col gap-2 px-3 pb-2 lg:px-4">
          {readOnly && (
            <Alert tone="warning" title="Ce projet est dans la corbeille">
              Restaure-le depuis <Link href={projectRoutes.list} className="underline">Projets</Link> pour retoucher la photo. Les retouches sont affichées en lecture seule.
            </Alert>
          )}
          <EditorNotice notice={notice} />
          {notice?.sessionEnded && (
            <ButtonLink href={signInWithReturn(photoRoutes.editor(project.id))} variant="secondary" className="self-start">
              Se reconnecter
            </ButtonLink>
          )}
        </div>
      )}

      {snapshot.status === "loading" ? (
        <div role="status" aria-live="polite" className="min-h-0 flex-1 p-3">
          <span className="sr-only">Chargement des retouches…</span>
          <Skeleton className="h-full" />
        </div>
      ) : snapshot.status === "error" ? (
        <div className="p-4">
          <Button variant="secondary" onClick={() => void session.load()}>
            Réessayer
          </Button>
        </div>
      ) : showPicker ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[env(safe-area-inset-bottom)] lg:px-6">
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
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_23rem] lg:gap-4 lg:px-4 lg:pb-4">
          <div className="flex min-h-0 flex-1 flex-col">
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
          <aside className="flex max-h-[42dvh] min-h-0 shrink-0 flex-col border-t border-line lg:max-h-none lg:rounded-2xl lg:border">
            <div
              role="tabpanel"
              id={`tool-panel-${tool.id}`}
              aria-labelledby={`tool-tab-${tool.id}`}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3"
            >
              <tool.Panel {...toolProps} />
              <section aria-labelledby="history-title" className="mt-6 border-t border-line pt-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h2 id="history-title" className="text-xs font-semibold tracking-eyebrow text-fg-subtle uppercase">
                    Historique
                  </h2>
                  {ready && !readOnly && snapshot.state.sourceMediaId && !picking && (
                    <Button variant="ghost" size="sm" className="h-11" disabled={historyBusy} onClick={() => setPicking(true)}>
                      <Icon name="photo" size={16} />
                      Changer de photo
                    </Button>
                  )}
                </div>
                <HistoryList items={snapshot.recent} head={snapshot.headSequence} />
              </section>
            </div>
            <div
              role="tablist"
              aria-label="Outils"
              className="flex shrink-0 overflow-x-auto border-t border-line px-1 pb-[env(safe-area-inset-bottom)] [scrollbar-width:none] lg:order-first lg:flex-wrap lg:border-t-0 lg:border-b lg:pb-0"
            >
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
                    "relative flex min-h-16 min-w-[4.5rem] shrink-0 flex-col items-center justify-center gap-1 px-2 text-[11px] font-medium text-fg-subtle hover:text-fg",
                    "aria-selected:text-fg aria-selected:after:absolute aria-selected:after:bottom-1.5 aria-selected:after:size-1 aria-selected:after:rounded-full aria-selected:after:bg-accent",
                  )}
                >
                  <PhotoIcon name={entry.icon} size={22} />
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
  source: SourceImageState;
  onRetry: () => void;
  onChange?: () => void;
  render: (decoded: Extract<SourceImageState, { status: "ready" }>["decoded"]) => ReactNode;
}) {
  if (source.status === "ready") return <>{render(source.decoded)}</>;
  if (source.status === "error") {
    const heic = /hei[cf]/i.test(source.contentType ?? "");
    const messages = {
      network: { title: "La photo n'a pas pu être téléchargée", text: "Vérifie ta connexion et réessaie. L'original reste intact." },
      missing: { title: "La photo n'est plus dans ta bibliothèque", text: "Elle a été supprimée de la bibliothèque. Choisis une autre photo ; tes retouches sont gardées." },
      decode: {
        title: "Ce navigateur ne peut pas afficher cette photo",
        text: heic
          ? "Les photos HEIC ne s'affichent que dans les navigateurs qui décodent le HEIC (comme Safari). Ouvre le projet dans un tel navigateur, ou choisis une autre photo. L'original reste intact."
          : "Le fichier n'a pas pu être lu ici. Essaie un autre navigateur ou choisis une autre photo. L'original reste intact.",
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
              Réessayer
            </Button>
          )}
          {onChange && (
            <Button variant="secondary" onClick={onChange}>
              Choisir une autre photo
            </Button>
          )}
        </div>
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">Chargement de la photo…</span>
      <Skeleton className="h-[52dvh]" />
    </div>
  );
}
