/**
 * Persistence of the refresh token.
 *
 * The access token is never persisted: it lives in memory only (session
 * manager). The refresh token is kept in localStorage under a single key so
 * that a session survives a reload and is shared by the tabs of the browser.
 *
 * Trade-off: any script running on the origin can read localStorage, so an
 * XSS flaw would expose the refresh token. The strict Content-Security-Policy
 * (src/config/security-headers.ts) blocks third-party scripts, React escapes
 * rendered text, and the backend rotates and can revoke refresh tokens. An
 * httpOnly cookie would need a same-site backend (cookie mode), which the
 * current bearer-token API does not offer.
 */
export const REFRESH_TOKEN_STORAGE_KEY = "cas.auth.refresh_token";

export interface RefreshTokenStore {
  get(): string | null;
  set(token: string): void;
  clear(): void;
  /** Notified when another tab changes or removes the token. */
  subscribe(listener: (token: string | null) => void): () => void;
}

export function createMemoryTokenStore(initial: string | null = null): RefreshTokenStore {
  let token = initial;
  return {
    get: () => token,
    set: (value) => {
      token = value;
    },
    clear: () => {
      token = null;
    },
    subscribe: () => () => undefined,
  };
}

/**
 * localStorage-backed store. Falls back to memory when storage is unavailable
 * (disabled storage, some private browsing modes): the session then lasts
 * until the tab is closed.
 */
export function createLocalStorageTokenStore(
  storage: Storage,
  eventTarget?: Pick<Window, "addEventListener" | "removeEventListener">,
): RefreshTokenStore {
  const fallback = createMemoryTokenStore();
  let usable = true;

  function attempt<T>(operation: () => T, onFailure: () => T): T {
    if (!usable) return onFailure();
    try {
      return operation();
    } catch {
      usable = false;
      return onFailure();
    }
  }

  return {
    get: () => attempt(() => storage.getItem(REFRESH_TOKEN_STORAGE_KEY), fallback.get),
    set: (token) =>
      attempt(
        () => storage.setItem(REFRESH_TOKEN_STORAGE_KEY, token),
        () => fallback.set(token),
      ),
    clear: () => {
      fallback.clear();
      attempt(
        () => storage.removeItem(REFRESH_TOKEN_STORAGE_KEY),
        () => undefined,
      );
    },
    subscribe: (listener) => {
      if (!eventTarget) return () => undefined;
      const onStorage = (event: StorageEvent) => {
        if (event.storageArea === storage && (event.key === REFRESH_TOKEN_STORAGE_KEY || event.key === null)) {
          listener(event.key === null ? null : event.newValue);
        }
      };
      eventTarget.addEventListener("storage", onStorage);
      return () => eventTarget.removeEventListener("storage", onStorage);
    },
  };
}
