"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { formatDateTime, kindLabels } from "@/modules/projects/format";
import { projectRoutes } from "@/modules/projects/routes";
import type { SessionManager } from "@/services/auth/session-manager";
import type { MediaApi } from "@/services/media/media-api";
import { mediaApiFor } from "@/services/media/session-media-api";
import { describeProjectError } from "@/services/projects/errors";
import { createProjectsService } from "@/services/projects/projects-api";
import type { Project } from "@/types/projects";
import { useProjectCover } from "../use-project-cover";

/** Number of projects shown on the dashboard (latest updated first, as the API sorts them). */
export const RECENT_PROJECTS_COUNT = 6;

/**
 * "Recent projects" card of the dashboard (DSH). Signed in: the latest
 * updated projects with a cover thumbnail when the project has a ready image,
 * loaded only when the row becomes visible. Signed out: the placeholder of the
 * foundation build, unchanged.
 */
export function RecentProjects() {
  const session = useSession();
  if (session.status === "signed_in" && session.manager) return <SignedInRecentProjects manager={session.manager} />;
  if (session.status === "loading") {
    return (
      <ProjectsCard>
        <div role="status" aria-live="polite" className="flex flex-col gap-2">
          <span className="sr-only">Loading your projects…</span>
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      </ProjectsCard>
    );
  }
  return <SignedOutProjects />;
}

function ProjectsCard({ title = "Projects", action, children }: { title?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="lg:col-span-2 lg:self-start">
      <CardHeader>
        <CardTitle id="recent-projects-title">{title}</CardTitle>
        {action}
      </CardHeader>
      <CardBody>{children}</CardBody>
    </Card>
  );
}

function SignedOutProjects() {
  return (
    <ProjectsCard>
      <div className="flex flex-col items-center justify-center gap-3 rounded-md border border-dashed border-line px-6 py-10 text-center">
        <span className="grid size-11 place-items-center rounded-full bg-surface-raised text-fg-subtle">
          <Icon name="projects" />
        </span>
        <div>
          <p className="font-medium text-fg">No projects yet</p>
          <p className="mt-1 max-w-sm text-fg-muted">
            Project creation, saving and reopening are scheduled for roadmap stage 1B (shared backend) and phase 2 (web application).
          </p>
        </div>
      </div>
    </ProjectsCard>
  );
}

type ListState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; items: Project[] };

function SignedInRecentProjects({ manager }: { manager: SessionManager }) {
  const service = useMemo(() => createProjectsService(manager), [manager]);
  const mediaApi = useMemo(() => mediaApiFor(manager), [manager]);
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const retryRef = useRef<HTMLButtonElement>(null);
  const retried = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    service.listProjects({ limit: RECENT_PROJECTS_COUNT, signal: controller.signal }).then(
      (page) => {
        const items = [...page.items].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, RECENT_PROJECTS_COUNT);
        setState({ status: "ready", items });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: describeProjectError(error, "list").message });
      },
    );
    return () => controller.abort();
  }, [service, attempt]);

  // After a failed retry, keep the focus on the retry button (it was re-rendered).
  useEffect(() => {
    if (state.status === "error" && retried.current) retryRef.current?.focus();
  }, [state]);

  const retry = useCallback(() => {
    retried.current = true;
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  const allLink = (
    <Link
      href={projectRoutes.list}
      className="-my-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-accent underline-offset-4 hover:underline"
    >
      All projects
      <Icon name="arrowRight" size={16} />
    </Link>
  );

  return (
    <ProjectsCard title="Recent projects" action={allLink}>
      {state.status === "loading" ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-2">
          <span className="sr-only">Loading your projects…</span>
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      ) : state.status === "error" ? (
        <Alert tone="danger" title="Your projects could not be loaded.">
          <p>{state.message}</p>
          <Button ref={retryRef} className="mt-3" variant="secondary" onClick={retry}>
            <Icon name="retry" size={16} />
            Try again
          </Button>
        </Alert>
      ) : state.items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-md border border-dashed border-line px-6 py-10 text-center">
          <span className="grid size-11 place-items-center rounded-full bg-surface-raised text-fg-subtle">
            <Icon name="projects" />
          </span>
          <div>
            <p className="font-medium text-fg">No projects yet</p>
            <p className="mt-1 max-w-sm text-fg-muted">Create a project to keep your edits, history and versions in one place.</p>
          </div>
          <ButtonLink href={projectRoutes.list} variant="primary">
            <Icon name="plus" size={18} />
            Create a project
          </ButtonLink>
        </div>
      ) : (
        <ul aria-labelledby="recent-projects-title" className="-mx-2 flex flex-col">
          {state.items.map((project) => (
            <li key={project.id}>
              <RecentProjectLink project={project} mediaApi={mediaApi} />
            </li>
          ))}
        </ul>
      )}
    </ProjectsCard>
  );
}

function RecentProjectLink({ project, mediaApi }: { project: Project; mediaApi: MediaApi }) {
  const ref = useRef<HTMLAnchorElement>(null);
  const cover = useProjectCover(mediaApi, project.id, ref);
  return (
    <Link
      ref={ref}
      href={projectRoutes.detail(project.id)}
      className="flex min-h-14 items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-surface-hover"
    >
      <span
        className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-md border border-line bg-surface-raised text-fg-subtle"
        data-testid="project-cover"
        data-cover={cover ? "image" : "icon"}
      >
        {cover ? (
          // A blob: URL of a server-made JPEG; next/image cannot optimize it.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={cover} alt="" className="h-full w-full object-cover" />
        ) : (
          <Icon name="projects" size={20} />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium text-fg">{project.name}</span>
        <span className="truncate text-xs text-fg-muted">
          {kindLabels[project.kind]} · Updated {formatDateTime(project.updated_at)}
        </span>
      </span>
      <Icon name="arrowRight" size={16} className="shrink-0 text-fg-subtle" />
    </Link>
  );
}
