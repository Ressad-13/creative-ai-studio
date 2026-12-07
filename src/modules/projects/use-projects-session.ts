"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo } from "react";
import { useSession } from "@/hooks/use-session";
import { signInWithReturn } from "@/modules/accounts/routes";
import { currentWebDevice } from "@/services/projects/device";
import { createProjectsService, type ProjectsService } from "@/services/projects/projects-api";

/**
 * Session gate of the project pages: while signed out (and the session check
 * did not fail), the user is sent to the sign-in page with a return path.
 * When signed in, returns the projects service bound to the session.
 */
export function useProjectsSession() {
  const session = useSession();
  const router = useRouter();
  const { status, restoreError, manager } = session;
  const redirecting = status === "signed_out" && !restoreError;

  useEffect(() => {
    if (!redirecting) return;
    const here = `${window.location.pathname}${window.location.search}`;
    router.replace(signInWithReturn(here));
  }, [redirecting, router]);

  const service: ProjectsService | null = useMemo(
    () => (manager ? createProjectsService(manager, { authorDevice: currentWebDevice() }) : null),
    [manager],
  );

  return {
    status,
    restoreError,
    redirecting,
    manager,
    /** Non-null only when signed in. */
    service: status === "signed_in" ? service : null,
    accountId: session.account?.id ?? null,
  };
}
