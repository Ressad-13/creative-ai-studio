"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { PageContainer, PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatDateTime, validateProjectName } from "@/modules/projects/format";
import { SessionGate } from "@/modules/projects/components/session-gate";
import { describeProjectError } from "@/services/projects/errors";
import type { ProjectsService } from "@/services/projects/projects-api";
import { PROJECT_NAME_MAX_LENGTH, type Project } from "@/types/projects";
import { photoRoutes } from "../routes";

interface PhotoProjectsViewProps {
  eyebrow?: string;
  title?: string;
  description?: string;
  /** This page's path (the return path after signing in). */
  returnPath?: string;
  /** Tool the editor opens on (?tool=), e.g. "grade" from the Color Grading page. */
  tool?: string;
}

/** /photo-studio (and /color-grading, opening on the Grade tool): open a photo project or create one. */
export function PhotoProjectsView({
  eyebrow = "Créer",
  title = "Studio photo",
  description = "Retouche non destructive : ta photo d'origine reste intacte, chaque retouche est une étape que tu peux annuler.",
  returnPath = photoRoutes.list,
  tool,
}: PhotoProjectsViewProps = {}) {
  return (
    <PageContainer>
      <PageHeader eyebrow={eyebrow} title={title} description={description} />
      <SessionGate returnPath={returnPath}>{(service) => <PhotoProjects service={service} tool={tool} />}</SessionGate>
    </PageContainer>
  );
}

const editorHref = (projectId: string, tool?: string) => `${photoRoutes.editor(projectId)}${tool ? `?tool=${encodeURIComponent(tool)}` : ""}`;

type ListState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: Project[]; cursor: string | null; loadingMore: boolean; moreError?: string };

function PhotoProjects({ service, tool }: { service: ProjectsService; tool?: string }) {
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    service.listProjects({ signal: controller.signal }).then(
      (page) =>
        setState({ status: "ready", items: page.items.filter((item) => item.kind === "photo"), cursor: page.next_cursor, loadingMore: false }),
      (error: unknown) => {
        if (!controller.signal.aborted) setState({ status: "error", message: describeProjectError(error, "list").message });
      },
    );
    return () => controller.abort();
  }, [service, attempt]);

  async function loadMore() {
    if (state.status !== "ready" || !state.cursor || state.loadingMore) return;
    setState({ ...state, loadingMore: true, moreError: undefined });
    try {
      const page = await service.listProjects({ cursor: state.cursor });
      setState((current) =>
        current.status !== "ready"
          ? current
          : {
              status: "ready",
              items: [...current.items, ...page.items.filter((item) => item.kind === "photo" && !current.items.some((known) => known.id === item.id))],
              cursor: page.next_cursor,
              loadingMore: false,
            },
      );
    } catch (error) {
      setState((current) => (current.status === "ready" ? { ...current, loadingMore: false, moreError: describeProjectError(error, "list").message } : current));
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section aria-labelledby="photo-projects-title" className="flex flex-col gap-3">
        <h2 id="photo-projects-title" className="text-sm font-semibold text-fg">
          Tes projets photo
        </h2>
        {state.status === "loading" ? (
          <div role="status" aria-live="polite" className="flex flex-col gap-2">
            <span className="sr-only">Chargement de tes projets photo…</span>
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </div>
        ) : state.status === "error" ? (
          <div className="flex flex-col items-start gap-3">
            <Alert tone="danger" title="Tes projets n'ont pas pu être chargés">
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
        ) : (
          <>
            {state.items.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line-strong p-6 text-sm text-fg-muted">
                {state.cursor ? "Aucun projet photo dans cette page de tes projets." : "Aucun projet photo pour l'instant. Crées-en un pour commencer."}
              </p>
            ) : (
              <ul aria-label="Projets photo" className="flex flex-col gap-2">
                {state.items.map((project) => (
                  <li key={project.id}>
                    <Link
                      href={editorHref(project.id, tool)}
                      className="flex min-h-16 items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3 hover:border-line-strong"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-fg">{project.name}</span>
                        <span className="block text-xs text-fg-muted">
                          {project.deleted_at ? "Dans la corbeille · " : ""}Modifié le {formatDateTime(project.updated_at)}
                        </span>
                      </span>
                      <Icon name="arrowRight" size={18} className="shrink-0 text-fg-subtle" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {state.moreError && (
              <Alert tone="danger" title="La suite des projets n'a pas pu être chargée">
                {state.moreError}
              </Alert>
            )}
            {state.cursor && (
              <Button variant="secondary" className="self-start" aria-disabled={state.loadingMore || undefined} onClick={() => void loadMore()}>
                {state.loadingMore ? "Chargement…" : "Afficher plus"}
              </Button>
            )}
          </>
        )}
      </section>
      <CreatePhotoProject service={service} tool={tool} />
    </div>
  );
}

function CreatePhotoProject({ service, tool }: { service: ProjectsService; tool?: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const titleId = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const error = validateProjectName(name);
    setNameError(error);
    setFormError(null);
    if (error) {
      nameRef.current?.focus();
      return;
    }
    setPending(true);
    try {
      const project = await service.createProject({ name, kind: "photo" });
      router.push(editorHref(project.id, tool));
    } catch (failure) {
      const described = describeProjectError(failure, "create");
      if (described.fieldErrors.name) setNameError(described.fieldErrors.name);
      else setFormError(described.message);
      setPending(false);
    }
  }

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 self-start rounded-lg border border-line bg-surface p-4">
      <h2 id={titleId} className="text-sm font-semibold text-fg">
        Nouveau projet photo
      </h2>
      <form noValidate onSubmit={submit} className="flex flex-col gap-3">
        <FormField id="photo-project-name" label="Nom" required error={nameError ?? undefined}>
          {(field) => (
            <Input
              {...field}
              ref={nameRef}
              value={name}
              readOnly={!hydrated}
              maxLength={PROJECT_NAME_MAX_LENGTH * 2}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </FormField>
        {formError && (
          <Alert tone="danger" title="Le projet n'a pas été créé">
            {formError}
          </Alert>
        )}
        <Button type="submit" aria-disabled={pending || undefined}>
          <Icon name="plus" size={18} />
          {pending ? "Création…" : "Créer et ouvrir"}
        </Button>
      </form>
    </section>
  );
}
