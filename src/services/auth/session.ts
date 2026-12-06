import { apiClient } from "@/services/api/client";
import { SessionManager } from "./session-manager";
import { createLocalStorageTokenStore, createMemoryTokenStore, type RefreshTokenStore } from "./token-storage";

let manager: SessionManager | null = null;

function browserTokenStore(): RefreshTokenStore {
  if (typeof window === "undefined") return createMemoryTokenStore();
  try {
    // Reading window.localStorage throws when storage is blocked.
    return createLocalStorageTokenStore(window.localStorage, window);
  } catch {
    return createMemoryTokenStore();
  }
}

/** Browser-wide session manager (one per page), created on first use. */
export function getSessionManager(): SessionManager {
  manager ??= new SessionManager({ client: apiClient, store: browserTokenStore() });
  return manager;
}
