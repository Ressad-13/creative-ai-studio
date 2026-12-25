"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon, type IconName } from "@/components/ui/icon";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/hooks/use-session";
import { formatBytes, formatDate } from "@/modules/media/format";
import { mediaStatusLabels, mediaStatusTones } from "@/modules/media/status";
import { accountRoutes } from "@/modules/accounts/routes";
import type { SessionManager } from "@/services/auth/session-manager";
import { mediaKind, type MediaKind } from "@/services/media/content-types";
import { mediaApiFor } from "@/services/media/session-media-api";
import type { Media } from "@/types/media";

/** Latest files shown on the dashboard (the API returns the newest first). */
export const MEDIA_SUMMARY_COUNT = 5;

const kindIcon: Record<MediaKind, IconName> = { image: "photo", video: "video", audio: "audio", other: "file" };

/**
 * "Media library" card of the dashboard: the latest files of the signed-in
 * user from GET /api/v1/media (no totals: the API does not return a count, and
 * the dashboard never shows numbers it does not have).
 */
export function MediaSummary() {
  const session = useSession();
  if (session.status === "signed_in" && session.manager) return <SignedInMedia manager={session.manager} />;
  return (
    <MediaCard>
      {session.status === "loading" ? (
        <Loading />
      ) : (
        <EmptyState
          icon="library"
          title="Connecte-toi pour voir tes fichiers"
          description="Tes fichiers sont privés, liés à ton compte."
          actions={
            <ButtonLink href={accountRoutes.signIn} variant="secondary" size="md">
              Se connecter
            </ButtonLink>
          }
        />
      )}
    </MediaCard>
  );
}

function MediaCard({ action, children }: { action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card role="region" aria-labelledby="media-summary-title">
      <CardHeader>
        <CardTitle id="media-summary-title">Media library</CardTitle>
        {action}
      </CardHeader>
      <CardBody>{children}</CardBody>
    </Card>
  );
}

function Loading() {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-2">
      <span className="sr-only">Chargement de tes fichiers…</span>
      <Skeleton className="h-11" />
      <Skeleton className="h-11" />
      <Skeleton className="h-11" />
    </div>
  );
}

type State = { status: "loading" } | { status: "error" } | { status: "ready"; items: Media[] };

function SignedInMedia({ manager }: { manager: SessionManager }) {
  const api = useMemo(() => mediaApiFor(manager), [manager]);
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.list({ limit: MEDIA_SUMMARY_COUNT }, controller.signal).then(
      (page) => setState({ status: "ready", items: page.items.slice(0, MEDIA_SUMMARY_COUNT) }),
      () => {
        if (!controller.signal.aborted) setState({ status: "error" });
      },
    );
    return () => controller.abort();
  }, [api, attempt]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  const libraryLink = (
    <Link
      href="/media-library"
      className="-my-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-accent-fg underline-offset-4 hover:underline"
    >
      Ouvrir la bibliothèque
      <Icon name="arrowRight" size={16} />
    </Link>
  );

  return (
    <MediaCard action={libraryLink}>
      {state.status === "loading" ? (
        <Loading />
      ) : state.status === "error" ? (
        <Alert tone="danger" title="Tes fichiers n'ont pas pu être chargés.">
          <Button className="mt-2" variant="secondary" onClick={retry}>
            <Icon name="retry" size={16} />
            Réessayer
          </Button>
        </Alert>
      ) : state.items.length === 0 ? (
        <EmptyState
          icon="upload"
          title="Aucun fichier pour l'instant"
          description="Importe des photos, vidéos ou sons pour les utiliser dans tes projets."
          actions={
            <ButtonLink href="/media-library" variant="secondary">
              <Icon name="upload" size={18} />
              Importer des fichiers
            </ButtonLink>
          }
        />
      ) : (
        <>
          <p className="mb-2 text-xs text-fg-subtle">Derniers imports</p>
          <ul aria-label="Derniers fichiers" className="-mx-1 flex flex-col">
            {state.items.map((media) => (
              <li key={media.id} className="flex min-h-12 items-center gap-3 rounded-md px-1 py-1.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-md border border-line bg-surface-raised text-fg-subtle">
                  <Icon name={kindIcon[mediaKind(media.content_type)]} size={18} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm text-fg">{media.filename}</span>
                  <span className="truncate text-xs text-fg-subtle">
                    {formatBytes(media.size_bytes)} · {formatDate(media.created_at)}
                  </span>
                </span>
                {media.status !== "ready" && <Pill tone={mediaStatusTones[media.status]}>{mediaStatusLabels[media.status]}</Pill>}
              </li>
            ))}
          </ul>
        </>
      )}
    </MediaCard>
  );
}
