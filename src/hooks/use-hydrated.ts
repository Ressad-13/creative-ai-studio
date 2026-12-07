import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * false while the page is server-rendered HTML (before React hydrates), true after.
 *
 * Seen with WebKit (Safari engine) in CI: text typed into a server-rendered field
 * before hydration was erased by React when it took over the field. Inputs stay
 * read-only until hydration, so nothing typed can be lost silently.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
