"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { MediaThumbnail } from "@/modules/media/components/media-grid";
import { formatBytes } from "@/modules/media/format";
import { mediaStatusLabels, mediaStatusTones } from "@/modules/media/status";
import { describeMediaError } from "@/services/media/errors";
import type { MediaApi } from "@/services/media/media-api";
import { mediaApiFor } from "@/services/media/session-media-api";
import type { Media } from "@/types/media";

/** Media shown on the project page; the library lists the rest. */
export const PROJECT_MEDIA_COUNT = 12;

export function projectMediaLibraryHref(projectId: string): string {
  return `/media-library?project_id=${encodeURIComponent(projectId)}`;
}

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: Media[]; more: boolean };

/**
 * "Média" section of the project page: the project's files
 * (GET /api/v1/media?project_id=) with their thumbnails, and a link to the
 * library filtered on the project, where files are added to it.
 */
export function ProjectMedia({ projectId, readOnly }: { projectId: string; readOnly: boolean }) {
  const { manager } = useSession();
  const api = useMemo(() => (manager ? mediaApiFor(manager) : null), [manager]);
  if (!api) return null;
  return <ProjectMediaCard api={api} projectId={projectId} readOnly={readOnly} />;
}

function ProjectMediaCard({ api, projectId, readOnly }: { api: MediaApi; projectId: string; readOnly: boolean }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const retryRef = useRef<HTMLButtonElement>(null);
  const retried = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    api.list({ projectId, limit: PROJECT_MEDIA_COUNT }, controller.signal).then(
      (page) => setState({ status: "ready", items: page.items.filter((item) => item.project_id === projectId), more: page.next_cursor !== null }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: describeMediaError(error).message });
      },
    );
    return () => controller.abort();
  }, [api, projectId, attempt]);

  useEffect(() => {
    if (state.status === "error" && retried.current) retryRef.current?.focus();
  }, [state]);

  const href = projectMediaLibraryHref(projectId);

  return (
    <section aria-labelledby="project-media-title">
      <Card>
        <CardHeader>
          <CardTitle id="project-media-title" className="text-base">
            Média
          </CardTitle>
          {state.status === "ready" && state.items.length > 0 ? (
            <Link
              href={href}
              className="-my-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-accent underline-offset-4 hover:underline"
            >
              {readOnly ? "Ouvrir dans la bibliothèque" : "Ajouter des fichiers"}
              <Icon name="arrowRight" size={16} />
            </Link>
          ) : null}
        </CardHeader>
        <CardBody className="flex flex-col gap-3">
          {state.status === "loading" ? (
            <div role="status" aria-live="polite" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              <span className="sr-only">Chargement des fichiers du projet…</span>
              {Array.from({ length: 4 }, (_, index) => (
                <Skeleton key={index} className="aspect-square" />
              ))}
            </div>
          ) : state.status === "error" ? (
            <div className="flex flex-col items-start gap-2">
              <p className="text-sm text-danger">Les fichiers du projet n&apos;ont pas pu être chargés. {state.message}</p>
              <Button
                ref={retryRef}
                variant="secondary"
                onClick={() => {
                  retried.current = true;
                  setState({ status: "loading" });
                  setAttempt((value) => value + 1);
                }}
              >
                <Icon name="retry" size={16} />
                Réessayer
              </Button>
            </div>
          ) : state.items.length === 0 ? (
            <div className="flex flex-col items-start gap-3">
              <p>Aucun fichier dans ce projet pour l&apos;instant.</p>
              {readOnly ? null : (
                <Link href={href} className={buttonClasses({ variant: "secondary" })}>
                  <Icon name="upload" size={18} />
                  Ajouter des fichiers dans la bibliothèque
                </Link>
              )}
            </div>
          ) : (
            <>
              <ul aria-label="Fichiers du projet" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {state.items.map((media) => (
                  <li key={media.id} className="flex min-w-0 flex-col gap-1">
                    <span className="relative block aspect-square overflow-hidden rounded-md border border-line bg-surface-raised">
                      <MediaThumbnail api={api} media={media} />
                    </span>
                    <span className="truncate text-xs text-fg" title={media.filename}>
                      {media.filename}
                    </span>
                    <span className="flex flex-wrap items-center gap-1 text-[11px] text-fg-subtle">
                      {media.status === "ready" ? (
                        formatBytes(media.size_bytes)
                      ) : (
                        <Pill tone={mediaStatusTones[media.status]}>{mediaStatusLabels[media.status]}</Pill>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {state.more ? (
                <p className="text-xs text-fg-subtle">
                  Les {PROJECT_MEDIA_COUNT} fichiers les plus récents sont affichés.{" "}
                  <Link href={href} className="font-medium text-accent underline-offset-4 hover:underline">
                    Voir tous les fichiers de ce projet
                  </Link>
                </p>
              ) : null}
            </>
          )}
        </CardBody>
      </Card>
    </section>
  );
}
