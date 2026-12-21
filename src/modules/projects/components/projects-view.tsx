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
  { id: "active", label: "Projects" },
  { id: "trash", label: "Trash" },
];

function ProjectsScreen({ service }: { service: ProjectsService }) {
  const router = useRouter();
  const [view, setView] = useState<ProjectListView>("active");
  const [creating, setCreating] = useState(false);

  return (
    <>
      <PageHeader
        eyebrow="Manage"
        title="Projects"
        description="Create, rename, duplicate and restore your projects. Everything shown comes from your account on the server."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Icon name="plus" size={18} />
            New project
          </Button>
        }
      />
      <LibraryTabs current="projects" />
      <div role="group" aria-label="Show" className="flex gap-2">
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
        text: action === "restore" ? `"${project.name}" was restored to your projects.` : `"${project.name}" was deleted permanently.`,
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
        {view === "trash" ? "Trash" : "Your projects"}
      </h2>
      {notice && (
        <Alert ref={noticeRef} tone={notice.tone} title={notice.tone === "success" ? "Done" : "The action failed"}>
          {notice.text}
        </Alert>
      )}
      {state.status === "loading" ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-3">
          <span className="sr-only">Loading projects…</span>
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : state.status === "error" ? (
        <div className="flex flex-col items-start gap-3">
          <Alert tone="danger" title="The projects could not be loaded">
            {state.message}
          </Alert>
          <Button variant="secondary" onClick={reload}>
            <Icon name="refresh" size={18} />
            Try again
          </Button>
        </div>
      ) : state.items.length === 0 ? (
        <EmptyState view={view} onCreate={onCreate} />
      ) : (
        <>
          <ul className="flex flex-col gap-3" aria-label={view === "trash" ? "Projects in the trash" : "Projects"}>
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
            <Alert tone="danger" title="More projects could not be loaded">
              {moreError}
            </Alert>
          )}
          {state.cursor && (
            <Button variant="secondary" className="self-center" aria-disabled={loadingMore || undefined} onClick={() => void loadMore()}>
              {loadingMore ? "Loading…" : "Load more"}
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
          <p className="text-base font-medium text-fg">The trash is empty</p>
          <p className="max-w-sm text-sm text-fg-muted">Projects you move to the trash appear here until you restore or delete them.</p>
        </>
      ) : (
        <>
          <p className="text-base font-medium text-fg">No projects yet</p>
          <p className="max-w-sm text-sm text-fg-muted">Create your first project to start editing. Your history and versions are saved on the server.</p>
          <Button onClick={onCreate}>
            <Icon name="plus" size={18} />
            Create a project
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
          {kindLabels[project.kind]} · Updated {formatDateTime(project.updated_at)}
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
          <Pill tone="warning">In trash</Pill>
        </span>
        <span className="text-xs text-fg-subtle">
          {kindLabels[project.kind]}
          {project.deleted_at ? ` · Moved to the trash ${formatDateTime(project.deleted_at)}` : ""}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          aria-label={`Restore ${project.name}`}
          aria-disabled={pending || undefined}
          onClick={() => !pending && onRestore()}
        >
          <Icon name="restore" size={18} />
          Restore
        </Button>
        <ConfirmAction
          label="Delete permanently"
          ariaLabel={`Delete ${project.name} permanently`}
          question={`Delete "${project.name}" and its history for good?`}
          confirmLabel="Delete permanently"
          pendingLabel="Deleting…"
          pending={pending}
          onConfirm={onDelete}
        />
      </div>
    </Card>
  );
}
