"use client";

import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import {
  LOADING_SNAPSHOT,
  type SessionManager,
  type SessionSnapshot,
  type SessionStatus,
} from "@/services/auth/session-manager";
import type { AccountResponse } from "@/types/accounts";

/** Provided by <SessionProvider>; null during server rendering. */
export const SessionContext = createContext<SessionManager | null>(null);

const noopSubscribe = () => () => undefined;
const loadingSnapshot = () => LOADING_SNAPSHOT;

function missingManager(): never {
  throw new Error("La session n'est pas encore disponible.");
}

export interface UseSession extends SessionSnapshot {
  status: SessionStatus;
  account: AccountResponse | null;
  /** The manager, for actions. Null only during server rendering. */
  manager: SessionManager | null;
  /** Returns the manager or throws: for event handlers, which only run in the browser. */
  requireManager: () => SessionManager;
}

/**
 * Current session (account, status) and access to its actions.
 * Server rendering and hydration always see `loading`, so the markup matches.
 */
export function useSession(): UseSession {
  const manager = useContext(SessionContext);
  const snapshot = useSyncExternalStore(
    manager?.subscribe ?? noopSubscribe,
    manager?.getSnapshot ?? loadingSnapshot,
    loadingSnapshot,
  );
  return useMemo(
    () => ({ ...snapshot, manager, requireManager: () => manager ?? missingManager() }),
    [snapshot, manager],
  );
}
