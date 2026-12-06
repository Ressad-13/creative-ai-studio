"use client";

import { useEffect, useState, type ReactNode } from "react";
import { SessionContext } from "@/hooks/use-session";
import { getSessionManager } from "@/services/auth/session";
import type { SessionManager } from "@/services/auth/session-manager";

/**
 * Makes the browser session available to the tree and restores it from the
 * stored refresh token after hydration. Renders its children immediately:
 * pages show their own loading state while the session is being checked.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [manager] = useState<SessionManager | null>(() =>
    typeof window === "undefined" ? null : getSessionManager(),
  );

  useEffect(() => {
    if (!manager) return;
    manager.start();
    return manager.watchOtherTabs();
  }, [manager]);

  return <SessionContext value={manager}>{children}</SessionContext>;
}
