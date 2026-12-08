"use client";

import { useCallback, useEffect, useState } from "react";
import { EMPTY_LIBRARY_QUERY, libraryQueryString, parseLibraryQuery, type LibraryQuery } from "./library-query";

/**
 * The library query read from, and written to, the page URL (library-query.ts).
 * Read in the browser after hydration, so the page stays prerendered; `ready`
 * is false until then. Changes replace the current history entry (typing a
 * search does not add one entry per keystroke); back and forward re-read it.
 */
export function useLibraryQuery(): {
  query: LibraryQuery;
  ready: boolean;
  update: (changes: Partial<LibraryQuery>) => void;
} {
  const [state, setState] = useState<{ query: LibraryQuery; ready: boolean }>({
    query: EMPTY_LIBRARY_QUERY,
    ready: false,
  });

  useEffect(() => {
    const read = () => setState({ query: parseLibraryQuery(window.location.search), ready: true });
    // The URL is only readable after hydration.
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  const update = useCallback((changes: Partial<LibraryQuery>) => {
    setState((previous) => {
      const query = { ...previous.query, ...changes };
      const { pathname, search, hash } = window.location;
      const next = `${pathname}${libraryQueryString(query, search)}${hash}`;
      if (next !== `${pathname}${search}${hash}`) window.history.replaceState(window.history.state, "", next);
      return { ...previous, query };
    });
  }, []);

  return { ...state, update };
}
