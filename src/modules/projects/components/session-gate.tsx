"use client";

import { useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { signInWithReturn } from "@/modules/accounts/routes";
import type { ProjectsService } from "@/services/projects/projects-api";
import { describeProjectError } from "@/services/projects/errors";
import { useProjectsSession } from "../use-projects-session";

/**
 * Renders its children only for a signed-in user. While the session is being
 * checked, a skeleton; when signed out, a redirect to the sign-in page; when
 * the check failed (backend unreachable), the error with a retry.
 */
export function SessionGate({
  returnPath,
  children,
}: {
  returnPath: string;
  children: (service: ProjectsService) => ReactNode;
}) {
  const { status, restoreError, manager, service } = useProjectsSession();
  const [retrying, setRetrying] = useState(false);

  if (service) return <>{children(service)}</>;

  if (status === "signed_out" && restoreError && manager) {
    return (
      <div className="flex flex-col gap-4">
        <Alert tone="warning" title="Impossible de vérifier ta session.">
          {describeProjectError(restoreError, "load").message}
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Button
            aria-disabled={retrying || undefined}
            onClick={async () => {
              if (retrying) return;
              setRetrying(true);
              await manager.restore();
              setRetrying(false);
            }}
          >
            {retrying ? "Vérification…" : "Réessayer"}
          </Button>
          <ButtonLink href={signInWithReturn(returnPath)} variant="secondary">
            Se connecter
          </ButtonLink>
        </div>
      </div>
    );
  }

  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
      <span className="sr-only">{status === "signed_out" ? "Redirection vers la connexion…" : "Vérification de ta session…"}</span>
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
    </div>
  );
}
