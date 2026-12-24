"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { InstallCard } from "@/components/pwa/install-card";
import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { accountRoutes } from "@/modules/accounts/routes";
import type { SessionManager } from "@/services/auth/session-manager";
import type { MediaApi } from "@/services/media/media-api";
import { mediaApiFor } from "@/services/media/session-media-api";
import { describeProjectError } from "@/services/projects/errors";
import { createProjectsService } from "@/services/projects/projects-api";
import type { Project } from "@/types/projects";
import { homeKindLabels, projectOpenHref, relativeDate } from "../home-format";
import { useProjectCover } from "../use-project-cover";

/** Projects asked for: the one to resume and six recent ones (latest updated first). */
export const HOME_PROJECTS_COUNT = 7;

const NEW: readonly { href: string; label: string; icon: IconName }[] = [
  { href: "/photo-studio", label: "Photo", icon: "photo" },
  { href: "/video-studio", label: "Vidéo", icon: "video" },
  { href: "/audio-studio", label: "Audio", icon: "audio" },
];

/**
 * Home screen (docs/design/mockups v3): the last project in large to resume
 * it, three ways to start something new, then the recent projects as a photo
 * grid. Real data only (projects and media APIs); technical state lives on
 * the Outils page.
 */
export function DashboardView() {
  const session = useSession();
  return (
    <div className="mx-auto flex w-full max-w-3xl animate-fade-in flex-col gap-9 px-5 pt-5 pb-10 lg:max-w-5xl lg:px-10 lg:pt-10">
      {session.status === "signed_in" && session.manager ? (
        <SignedInHome manager={session.manager} />
      ) : session.status === "loading" ? (
        <>
          <HeroSkeleton />
          <NewSection />
        </>
      ) : (
        <SignedOutHome />
      )}
      <InstallCard />
    </div>
  );
}

function Caption({ id, children, action }: { id: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 id={id} className="text-xs font-semibold tracking-eyebrow text-fg-subtle uppercase">
        {children}
      </h2>
      {action}
    </div>
  );
}

function NewSection() {
  return (
    <section aria-labelledby="home-new">
      <Caption id="home-new">Nouveau</Caption>
      <ul className="grid grid-cols-3 gap-2 lg:gap-3" data-testid="home-new">
        {NEW.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              className="flex min-h-24 flex-col justify-between gap-5 rounded-2xl border border-line bg-surface p-3.5 text-[15px] font-semibold text-fg transition-colors duration-(--duration-fast) hover:bg-surface-hover"
            >
              <Icon name={item.icon} size={22} />
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HeroSkeleton() {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
      <span className="sr-only">Chargement de tes projets…</span>
      <Skeleton className="aspect-[7/5] rounded-2xl lg:aspect-[21/9]" />
      <Skeleton className="h-8 w-2/3" />
    </div>
  );
}

function SignedOutHome() {
  return (
    <>
      <section aria-labelledby="home-welcome" className="flex flex-col gap-5 pt-4">
        <h1 id="home-welcome" className="font-display text-[44px] leading-[1.02] tracking-tight text-fg lg:text-6xl">
          Retouche, monte et mixe.
          <br />
          <span className="text-fg-subtle">Directement sur ton téléphone.</span>
        </h1>
        <p className="max-w-md text-[15px] text-fg-muted">
          Tes projets restent privés sur ton compte, et les outils de détourage et d&apos;agrandissement tournent sur
          l&apos;appareil.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link
            href={accountRoutes.signIn}
            className="inline-flex min-h-11 items-center rounded-full bg-fg px-5 text-[15px] font-semibold text-canvas"
          >
            Se connecter
          </Link>
          <Link
            href={accountRoutes.signUp}
            className="inline-flex min-h-11 items-center rounded-full border border-line-strong px-5 text-[15px] font-semibold text-fg hover:bg-surface-hover"
          >
            Créer un compte
          </Link>
        </div>
      </section>
      <NewSection />
    </>
  );
}

type ListState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; items: Project[] };

function SignedInHome({ manager }: { manager: SessionManager }) {
  const service = useMemo(() => createProjectsService(manager), [manager]);
  const mediaApi = useMemo(() => mediaApiFor(manager), [manager]);
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const retryRef = useRef<HTMLButtonElement>(null);
  const retried = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    service.listProjects({ limit: HOME_PROJECTS_COUNT, signal: controller.signal }).then(
      (page) => {
        const items = [...page.items].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, HOME_PROJECTS_COUNT);
        setState({ status: "ready", items });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: describeProjectError(error, "list").message });
      },
    );
    return () => controller.abort();
  }, [service, attempt]);

  useEffect(() => {
    if (state.status === "error" && retried.current) retryRef.current?.focus();
  }, [state]);

  const retry = useCallback(() => {
    retried.current = true;
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  if (state.status === "loading") {
    return (
      <>
        <HeroSkeleton />
        <NewSection />
      </>
    );
  }
  if (state.status === "error") {
    return (
      <>
        <div role="alert" className="flex flex-col items-start gap-3 border-b border-line pb-6">
          <p className="font-display text-3xl text-fg">Tes projets n&apos;ont pas pu être chargés.</p>
          <p className="text-sm text-fg-muted">{state.message}</p>
          <Button ref={retryRef} variant="secondary" onClick={retry}>
            <Icon name="retry" size={16} />
            Réessayer
          </Button>
        </div>
        <NewSection />
      </>
    );
  }
  const [latest, ...recent] = state.items;
  if (!latest) {
    return (
      <>
        <section aria-labelledby="home-first" className="flex flex-col gap-2 pt-4">
          <h1 id="home-first" className="font-display text-[44px] leading-[1.02] tracking-tight text-fg">
            Ton premier projet
            <br />
            <span className="text-fg-subtle">commence ici.</span>
          </h1>
          <p className="text-[15px] text-fg-muted">Choisis ce que tu veux créer : tout est enregistré sur ton compte.</p>
        </section>
        <NewSection />
      </>
    );
  }
  return (
    <>
      <h1 className="sr-only">Accueil</h1>
      <section aria-labelledby="home-resume">
        <Caption id="home-resume">Reprendre</Caption>
        <ResumeHero project={latest} mediaApi={mediaApi} />
      </section>
      <NewSection />
      {recent.length > 0 && (
        <section aria-labelledby="home-recent">
          <Caption
            id="home-recent"
            action={
              <Link
                href="/media-library"
                className="-my-3 inline-flex min-h-11 items-center text-sm font-medium text-fg underline-offset-4 hover:underline"
              >
                Tout voir
              </Link>
            }
          >
            Récents
          </Caption>
          <ul aria-label="Projets récents" className="-mx-5 grid grid-cols-3 gap-0.5 lg:mx-0 lg:grid-cols-6 lg:gap-2">
            {recent.map((project) => (
              <li key={project.id}>
                <RecentTile project={project} mediaApi={mediaApi} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function kindIcon(kind: string): IconName {
  return kind === "video" ? "video" : kind === "audio" ? "audio" : kind === "photo" ? "photo" : "layers";
}

function meta(project: Project): string {
  return `${homeKindLabels[project.kind]} · modifié ${relativeDate(project.updated_at)}`;
}

function ResumeHero({ project, mediaApi }: { project: Project; mediaApi: MediaApi }) {
  const ref = useRef<HTMLAnchorElement>(null);
  const cover = useProjectCover(mediaApi, project.id, ref);
  return (
    <Link ref={ref} href={projectOpenHref(project)} className="group flex flex-col gap-3" data-testid="home-resume">
      <span
        className="grid aspect-[7/5] place-items-center overflow-hidden rounded-2xl bg-surface text-fg-subtle lg:aspect-[21/9]"
        data-testid="project-cover"
        data-cover={cover ? "image" : "icon"}
      >
        {cover ? (
          // A blob: URL of a server-made JPEG; next/image cannot optimize it.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={cover} alt="" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]" />
        ) : (
          <Icon name={kindIcon(project.kind)} size={40} />
        )}
      </span>
      <span className="flex items-end justify-between gap-4">
        <span className="flex min-w-0 flex-col gap-1.5">
          <span className="truncate font-display text-[30px] leading-none text-fg">{project.name}</span>
          <span className="truncate text-[13px] text-fg-subtle">{meta(project)}</span>
        </span>
        <span className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-fg px-5 text-[15px] font-semibold text-canvas">
          Continuer
        </span>
      </span>
    </Link>
  );
}

function RecentTile({ project, mediaApi }: { project: Project; mediaApi: MediaApi }) {
  const ref = useRef<HTMLAnchorElement>(null);
  const cover = useProjectCover(mediaApi, project.id, ref);
  return (
    <Link
      ref={ref}
      href={projectOpenHref(project)}
      aria-label={`${project.name}, ${meta(project)}`}
      className="relative grid aspect-square place-items-center overflow-hidden bg-surface text-fg-subtle lg:rounded-xl"
      data-testid="project-cover"
      data-cover={cover ? "image" : "icon"}
    >
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover} alt="" className="h-full w-full object-cover" />
      ) : (
        <span className="flex flex-col items-center gap-2 px-2 text-center">
          <Icon name={kindIcon(project.kind)} size={22} />
          <span className="line-clamp-2 text-xs font-medium text-fg-muted">{project.name}</span>
        </span>
      )}
    </Link>
  );
}
