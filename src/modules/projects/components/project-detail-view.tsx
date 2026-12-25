"use client";

import Link from "next/link";
import { useRouteId } from "@/lib/route-id";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { PageContainer } from "@/components/layout/page-header";
import { Icon } from "@/components/ui/icon";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { isApiError } from "@/services/api/client";
import { describeProjectError } from "@/services/projects/errors";
import type { ProjectsService } from "@/services/projects/projects-api";
import { PROJECT_NAME_MAX_LENGTH, type Project } from "@/types/projects";
import { formatDateTime, kindLabels, validateProjectName } from "../format";
import { projectRoutes } from "../routes";
import { ConfirmAction } from "./confirm-action";
import { HistoryPanel } from "./history-panel";
import { Notice, type NoticeState } from "./notice";
import { ProjectMedia } from "./project-media";
import { SessionGate } from "./session-gate";
import { VersionsPanel } from "./versions-panel";

/** /project-management/[projectId]: rename, duplicate, trash, history, versions and media. */
export function ProjectDetailView() {
  const projectId = useRouteId("projectId");
  return (
    <PageContainer>
      <Link
        href={projectRoutes.list}
        className="-my-2 inline-flex min-h-11 items-center gap-2 self-start text-sm text-fg-muted hover:text-fg"
      >
        <Icon name="arrowLeft" size={16} />
        Tous les projets
      </Link>
      <SessionGate returnPath={projectRoutes.detail(projectId)}>
        {(service) => <ProjectDetail key={projectId} projectId={projectId} service={service} />}
      </SessionGate>
    </PageContainer>
  );
}

type DetailState =
  | { status: "loading" }
  | { status: "not_found" }
  | { status: "error"; message: string }
  | { status: "ready"; project: Project };

function ProjectDetail({ projectId, service }: { projectId: string; service: ProjectsService }) {
  const [state, setState] = useState<DetailState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    service.getProject(projectId, controller.signal).then(
      (project) => setState({ status: "ready", project }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const described = describeProjectError(error, "load");
        setState(described.notFound ? { status: "not_found" } : { status: "error", message: described.message });
      },
    );
    return () => controller.abort();
  }, [service, projectId, attempt]);

  /** Reloads the project; a failure is reported by the caller's own message. */
  const reloadProject = useCallback(async (): Promise<Project | null> => {
    try {
      const project = await service.getProject(projectId);
      setState({ status: "ready", project });
      return project;
    } catch (error) {
      if (isApiError(error) && error.status === 404) setState({ status: "not_found" });
      return null;
    }
  }, [service, projectId]);

  const setProject = useCallback((project: Project) => setState({ status: "ready", project }), []);

  if (state.status === "loading") {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-4">
        <span className="sr-only">Chargement du projet…</span>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-40" />
        <Skeleton className="h-56" />
      </div>
    );
  }
  if (state.status === "not_found") {
    return (
      <div className="flex flex-col items-start gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Projet introuvable</h1>
        <p className="text-sm text-fg-muted">Ce projet n&apos;existe pas, a été supprimé définitivement ou appartient à un autre compte.</p>
        <ButtonLink href={projectRoutes.list} variant="secondary">
          Retour à tes projets
        </ButtonLink>
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="flex flex-col items-start gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Projet</h1>
        <Alert tone="danger" title="Le projet n'a pas pu être chargé">
          {state.message}
        </Alert>
        <Button
          variant="secondary"
          onClick={() => {
            setState({ status: "loading" });
            setAttempt((value) => value + 1);
          }}
        >
          Réessayer
        </Button>
      </div>
    );
  }

  const { project } = state;
  return (
    <>
      <header className="flex flex-col gap-2">
        <p className="text-xs font-medium tracking-[0.08em] text-accent uppercase">{kindLabels[project.kind]} project</p>
        <h1 className="text-2xl font-semibold tracking-tight break-words text-fg sm:text-[28px]">{project.name}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
          {project.deleted_at && <Pill tone="warning">Dans la corbeille</Pill>}
          <span>Modifié le {formatDateTime(project.updated_at)}</span>
          <span aria-hidden>·</span>
          <span>Créé le {formatDateTime(project.created_at)}</span>
        </p>
      </header>
      {project.deleted_at && <TrashBanner project={project} service={service} onRestored={setProject} />}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-6">
          {!project.deleted_at && <RenameCard project={project} service={service} onSaved={setProject} reloadProject={reloadProject} />}
          {!project.deleted_at && <ActionsCard project={project} service={service} reloadProject={reloadProject} />}
          <VersionsPanel project={project} service={service} reloadProject={reloadProject} />
          <ProjectMedia projectId={project.id} readOnly={!!project.deleted_at} />
        </div>
        <HistoryPanel project={project} service={service} reloadProject={reloadProject} />
      </div>
    </>
  );
}

function TrashBanner({ project, service, onRestored }: { project: Project; service: ProjectsService; onRestored: (project: Project) => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  return (
    <div className="flex flex-col gap-3">
      <Alert ref={ref} tone="warning" title="Ce projet est dans la corbeille">
        Il est en lecture seule jusqu&apos;à ce que tu le restaures.
        {project.deleted_at ? ` Mis à la corbeille le ${formatDateTime(project.deleted_at)}.` : ""}
      </Alert>
      {error && (
        <Alert tone="danger" title="Le projet n'a pas été restauré">
          {error}
        </Alert>
      )}
      <Button
        className="self-start"
        aria-disabled={pending || undefined}
        onClick={async () => {
          if (pending) return;
          setPending(true);
          setError(null);
          try {
            onRestored(await service.restoreProject(project.id));
          } catch (cause) {
            setError(describeProjectError(cause, "restore").message);
          } finally {
            setPending(false);
          }
        }}
      >
        <Icon name="restore" size={18} />
        {pending ? "Restauration…" : "Restaurer le projet"}
      </Button>
    </div>
  );
}

function RenameCard({
  project,
  service,
  onSaved,
  reloadProject,
}: {
  project: Project;
  service: ProjectsService;
  onSaved: (project: Project) => void;
  reloadProject: () => Promise<Project | null>;
}) {
  const [draft, setDraft] = useState(project.name);
  const [syncedName, setSyncedName] = useState(project.name);
  const [nameError, setNameError] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  // Move focus to a warning or error once it is rendered (not in requestAnimationFrame,
  // which can run before React commits the notice).
  useEffect(() => {
    if (notice && notice.tone !== "success") noticeRef.current?.focus();
  }, [notice]);

  // The server's name changed (rename elsewhere, conflict reload): show it.
  if (project.name !== syncedName) {
    setSyncedName(project.name);
    setDraft(project.name);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const error = validateProjectName(draft);
    setNameError(error);
    setNotice(null);
    if (error) {
      inputRef.current?.focus();
      return;
    }
    setPending(true);
    try {
      const updated = await service.renameProject(project.id, draft, project.version);
      onSaved(updated);
      setNotice({ tone: "success", title: "Nom enregistré." });
    } catch (cause) {
      const described = describeProjectError(cause, "rename");
      if (described.code === "version_conflict") {
        // Load the latest version so the user can review it and save again.
        await reloadProject();
        setNotice({ tone: "warning", title: "Le projet n'a pas été renommé", text: described.message });
      } else if (described.fieldErrors.name) {
        setNameError(described.fieldErrors.name);
        inputRef.current?.focus();
      } else {
        setNotice({ tone: "danger", title: "Le projet n'a pas été renommé", text: described.message });
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="rename-title">
      <Card>
        <CardHeader>
          <CardTitle id="rename-title" className="text-base">
            Nom
          </CardTitle>
        </CardHeader>
        <CardBody>
          <form noValidate aria-label="Renommer le projet" onSubmit={handleSubmit} className="flex flex-col gap-3">
            <Notice notice={notice} ref={noticeRef} />
            <FormField id="project-name" label="Nom du projet" required error={nameError}>
              {(control) => (
                <Input
                  {...control}
                  ref={inputRef}
                  name="name"
                  autoComplete="off"
                  maxLength={PROJECT_NAME_MAX_LENGTH * 2}
                  value={draft}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setNameError(null);
                  }}
                />
              )}
            </FormField>
            <Button type="submit" variant="secondary" className="self-start" aria-disabled={pending || undefined}>
              <Icon name="pencil" size={18} />
              {pending ? "Enregistrement…" : "Enregistrer le nom"}
            </Button>
          </form>
        </CardBody>
      </Card>
    </section>
  );
}

function ActionsCard({
  project,
  service,
  reloadProject,
}: {
  project: Project;
  service: ProjectsService;
  reloadProject: () => Promise<Project | null>;
}) {
  const [pending, setPending] = useState<"duplicate" | "trash" | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);

  async function duplicate() {
    if (pending) return;
    setPending("duplicate");
    setNotice(null);
    try {
      const copy = await service.duplicateProject(project.id);
      setNotice({
        tone: "success",
        title: "Projet dupliqué",
        text: (
          <>
            La copie « {copy.name} » a le même historique et les mêmes versions.{" "}
            <Link href={projectRoutes.detail(copy.id)} className="font-medium text-accent underline underline-offset-2">
              Ouvrir la copie
            </Link>
          </>
        ),
      });
    } catch (error) {
      setNotice({ tone: "danger", title: "Le projet n'a pas été dupliqué", text: describeProjectError(error, "duplicate").message });
    } finally {
      setPending(null);
    }
  }

  async function trash() {
    if (pending) return;
    setPending("trash");
    setNotice(null);
    try {
      await service.trashProject(project.id);
      await reloadProject();
    } catch (error) {
      setNotice({ tone: "danger", title: "Le projet n'a pas été mis à la corbeille", text: describeProjectError(error, "trash").message });
      setPending(null);
    }
  }

  return (
    <section aria-labelledby="actions-title">
      <Card>
        <CardHeader>
          <CardTitle id="actions-title" className="text-base">
            Actions
          </CardTitle>
        </CardHeader>
        <CardBody className="flex flex-col gap-3">
          <Notice notice={notice} />
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" aria-disabled={pending === "duplicate" || undefined} onClick={() => void duplicate()}>
              <Icon name="copy" size={18} />
              {pending === "duplicate" ? "Duplication…" : "Dupliquer"}
            </Button>
            <ConfirmAction
              label={
                <>
                  <Icon name="trash" size={18} />
                  Mettre à la corbeille
                </>
              }
              question="Mettre ce projet à la corbeille ? Tu pourras le restaurer plus tard."
              confirmLabel="Mettre à la corbeille"
              pendingLabel="Déplacement…"
              pending={pending === "trash"}
              onConfirm={() => void trash()}
            />
          </div>
        </CardBody>
      </Card>
    </section>
  );
}
