"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LibraryTabs } from "@/components/layout/library-tabs";
import { PageContainer, PageHeader } from "@/components/layout/page-header";
import { Icon } from "@/components/ui/icon";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { describeProjectError } from "@/services/projects/errors";
import type { ProjectListView, ProjectsService } from "@/services/projects/projects-api";
import type { Project } from "@/types/projects";
import { formatDateTime, kindLabels } from "../format";
import { projectRoutes } from "../routes";
import { ConfirmAction } from "./confirm-action";
import { CreateProjectDialog } from "./create-project-dialog";
import { SessionGate } from "./session-gate";

/** /project-management: the user's projects and the trash. */
export function ProjectsView() {
  return (
    <PageContainer>
      <SessionGate returnPath={projectRoutes.list}>{(service) => <ProjectsScreen service={service} />}</SessionGate>
    </PageContainer>
  );
}

const views: { id: ProjectListView; label: string }[] = [
  { id: "active", label: "Projets" },
  { id: "trash", label: "Corbeille" },
];

function ProjectsScreen({ service }: { service: ProjectsService }) {
  const router = useRouter();
  const [view, setView] = useState<ProjectListView>("active");
  const [creating, setCreating] = useState(false);

  return (
    <>
      <PageHeader
        eyebrow="Gérer"
        title="Projets"
        description="Crée, renomme, duplique et restaure tes projets. Tout ce qui s'affiche vient de ton compte sur le serveur."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Icon name="plus" size={18} />
            Nouveau projet
          </Button>
        }
      />
      <LibraryTabs current="projects" />
      <div role="group" aria-label="Afficher" className="flex gap-2">
        {views.map((entry) => (
          <button
            key={entry.id}
            type="button"
            aria-pressed={view === entry.id}
            onClick={() => setView(entry.id)}
            className={cn(
              "inline-flex h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium",
              view === entry.id
                ? "border-accent/50 bg-accent-soft text-fg"
                : "border-line text-fg-muted hover:border-line-strong hover:text-fg",
            )}
          >
            {entry.id === "trash" && <Icon name="trash" size={16} />}
            {entry.label}
          </button>
        ))}
      </div>
      <ProjectList key={view} view={view} service={service} onCreate={() => setCreating(true)} />
      <CreateProjectDialog
        open={creating}
        onClose={() => setCreating(false)}
        service={service}
        onCreated={(project) => {
          setCreating(false);
          router.push(projectRoutes.detail(project.id));
        }}
      />
    </>
  );
}

type ListState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: Project[]; cursor: string | null };

function ProjectList({ view, service, onCreate }: { view: ProjectListView; service: ProjectsService; onCreate: () => void }) {
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const headingId = `projects-${view}-heading`;

  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    service.listProjects({ view, signal: controller.signal }).then(
      (page) => setState({ status: "ready", items: page.items, cursor: page.next_cursor }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: describeProjectError(error, "list").message });
      },
    );
    return () => controller.abort();
  }, [service, view, attempt]);

  const reload = () => {
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  };

  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  async function loadMore() {
    if (state.status !== "ready" || !state.cursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await service.listProjects({ view, cursor: state.cursor });
      setState((current) =>
        current.status === "ready"
          ? {
              status: "ready",
              // A project updated meanwhile can appear on both pages: keep the first occurrence.
              items: [...current.items, ...page.items.filter((item) => !current.items.some((known) => known.id === item.id))],
              cursor: page.next_cursor,
            }
          : current,
      );
    } catch (error) {
      setMoreError(describeProjectError(error, "list").message);
    } finally {
      setLoadingMore(false);
    }
  }

  function remove(id: string) {
    setState((current) =>
      current.status === "ready" ? { ...current, items: current.items.filter((item) => item.id !== id) } : current,
    );
  }

  async function runOnProject(project: Project, action: "restore" | "delete") {
    if (pendingId) return;
    setPendingId(project.id);
    setNotice(null);
    try {
      if (action === "restore") await service.restoreProject(project.id);
      else await service.deleteProjectPermanently(project.id);
      remove(project.id);
      setNotice({
        tone: "success",
        text: action === "restore" ? `« ${project.name} » a été restauré dans tes projets.` : `« ${project.name} » a été supprimé définitivement.`,
      });
    } catch (error) {
      const described = describeProjectError(error, action);
      if (described.notFound) remove(project.id);
      setNotice({ tone: "danger", text: described.message });
    } finally {
      setPendingId(null);
    }
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className="sr-only">
        {view === "trash" ? "Corbeille" : "Tes projets"}
      </h2>
      {notice && (
        <Alert ref={noticeRef} tone={notice.tone} title={notice.tone === "success" ? "Terminé" : "L'action a échoué"}>
          {notice.text}
        </Alert>
      )}
      {state.status === "loading" ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-3">
          <span className="sr-only">Chargement des projets…</span>
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : state.status === "error" ? (
        <div className="flex flex-col items-start gap-3">
          <Alert tone="danger" title="Les projets n'ont pas pu être chargés">
            {state.message}
          </Alert>
          <Button variant="secondary" onClick={reload}>
            <Icon name="refresh" size={18} />
            Réessayer
          </Button>
        </div>
      ) : state.items.length === 0 ? (
        <EmptyState view={view} onCreate={onCreate} />
      ) : (
        <>
          <ul className="flex flex-col gap-3" aria-label={view === "trash" ? "Projets dans la corbeille" : "Projets"}>
            {state.items.map((project) => (
              <li key={project.id}>
                {view === "trash" ? (
                  <TrashItem
                    project={project}
                    pending={pendingId === project.id}
                    onRestore={() => void runOnProject(project, "restore")}
                    onDelete={() => void runOnProject(project, "delete")}
                  />
                ) : (
                  <ProjectItem project={project} />
                )}
              </li>
            ))}
          </ul>
          {moreError && (
            <Alert tone="danger" title="La suite des projets n'a pas pu être chargée">
              {moreError}
            </Alert>
          )}
          {state.cursor && (
            <Button variant="secondary" className="self-center" aria-disabled={loadingMore || undefined} onClick={() => void loadMore()}>
              {loadingMore ? "Chargement…" : "Afficher plus"}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

function EmptyState({ view, onCreate }: { view: ProjectListView; onCreate: () => void }) {
  return (
    <Card className="flex flex-col items-center gap-3 px-5 py-10 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-surface-raised text-accent">
        <Icon name={view === "trash" ? "trash" : "projects"} size={22} />
      </span>
      {view === "trash" ? (
        <>
          <p className="text-base font-medium text-fg">La corbeille est vide</p>
          <p className="max-w-sm text-sm text-fg-muted">Les projets mis à la corbeille apparaissent ici jusqu&apos;à ce que tu les restaures ou les supprimes.</p>
        </>
      ) : (
        <>
          <p className="text-base font-medium text-fg">Aucun projet pour l&apos;instant</p>
          <p className="max-w-sm text-sm text-fg-muted">Crée ton premier projet pour commencer. Ton historique et tes versions sont enregistrés sur le serveur.</p>
          <Button onClick={onCreate}>
            <Icon name="plus" size={18} />
            Créer un projet
          </Button>
        </>
      )}
    </Card>
  );
}

function ProjectItem({ project }: { project: Project }) {
  return (
    <Link
      href={projectRoutes.detail(project.id)}
      className="flex min-h-11 items-center gap-4 rounded-lg border border-line bg-surface px-4 py-3.5 shadow-panel transition-colors hover:border-line-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-surface-raised text-accent">
        <Icon name={project.kind === "mixed" ? "projects" : project.kind} size={20} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium text-fg">{project.name}</span>
        <span className="text-xs text-fg-subtle">
          {kindLabels[project.kind]} · modifié le {formatDateTime(project.updated_at)}
        </span>
      </span>
      <Icon name="arrowRight" size={18} className="shrink-0 text-fg-subtle" />
    </Link>
  );
}

function TrashItem({
  project,
  pending,
  onRestore,
  onDelete,
}: {
  project: Project;
  pending: boolean;
  onRestore: () => void;
  onDelete: () => void;
}) {
  return (
    <Card className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium text-fg">{project.name}</span>
          <Pill tone="warning">Dans la corbeille</Pill>
        </span>
        <span className="text-xs text-fg-subtle">
          {kindLabels[project.kind]}
          {project.deleted_at ? ` · Mis à la corbeille le ${formatDateTime(project.deleted_at)}` : ""}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          aria-label={`Restaurer ${project.name}`}
          aria-disabled={pending || undefined}
          onClick={() => !pending && onRestore()}
        >
          <Icon name="restore" size={18} />
          Restaurer
        </Button>
        <ConfirmAction
          label="Supprimer définitivement"
          ariaLabel={`Supprimer définitivement ${project.name}`}
          question={`Supprimer « ${project.name} » et son historique pour de bon ?`}
          confirmLabel="Supprimer définitivement"
          pendingLabel="Suppression…"
          pending={pending}
          onConfirm={onDelete}
        />
      </div>
    </Card>
  );
}
