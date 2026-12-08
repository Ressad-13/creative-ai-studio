"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ListMediaQuery, MediaApi } from "@/services/media/media-api";
import type { Media } from "@/types/media";
import { matchesLibraryQuery, type LibraryQuery } from "./library-query";

export const PAGE_SIZE = 24;

export interface MediaListState {
  items: Media[];
  nextCursor: string | null;
  status: "loading" | "ready" | "error";
  loadingMore: boolean;
  error: unknown;
}

/**
 * Cursor-paginated list of the user's media (GET /api/v1/media), filtered and
 * sorted by the server as `query` says (library-query.ts); a new query reloads
 * the first page. `upsert` and `remove` keep it in step with uploads and
 * deletions without reloading every page.
 */
export function useMediaList(api: MediaApi, query: LibraryQuery, enabled: boolean) {
  const [state, setState] = useState<MediaListState>({
    items: [],
    nextCursor: null,
    status: "loading",
    loadingMore: false,
    error: null,
  });
  const generation = useRef(0);
  const { projectId, status, kind, sort } = query;
  const q = query.q.trim();
  // What the server is asked; a new value (any filter, the sort) reloads the first page.
  const current = useMemo<LibraryQuery>(() => ({ projectId, status, q, kind, sort }), [projectId, status, q, kind, sort]);
  const request = useCallback(
    (cursor?: string): ListMediaQuery => ({ projectId, status, q, kind, sort, limit: PAGE_SIZE, cursor }),
    [projectId, status, q, kind, sort],
  );
  // An older backend may ignore ?status= or ?kind=: keep only what was asked.
  const keep = useCallback((item: Media) => matchesLibraryQuery(item, { ...current, q: "" }), [current]);

  const loadFirst = useCallback(async () => {
    const run = ++generation.current;
    setState((previous) => ({ ...previous, status: "loading", error: null }));
    try {
      const page = await api.list(request());
      if (run !== generation.current) return;
      setState({ items: page.items.filter(keep), nextCursor: page.next_cursor, status: "ready", loadingMore: false, error: null });
    } catch (error) {
      if (run !== generation.current) return;
      setState((previous) => ({ ...previous, status: "error", error }));
    }
  }, [api, request, keep]);

  useEffect(() => {
    if (!enabled) return;
    void loadFirst();
    return () => {
      generation.current += 1;
    };
  }, [enabled, loadFirst]);

  const loadMore = useCallback(async () => {
    const cursor = state.nextCursor;
    if (!cursor || state.loadingMore) return;
    const run = generation.current;
    setState((previous) => ({ ...previous, loadingMore: true, error: null }));
    try {
      const page = await api.list(request(cursor));
      if (run !== generation.current) return;
      setState((previous) => {
        const known = new Set(previous.items.map((item) => item.id));
        const fresh = page.items.filter((item) => !known.has(item.id) && keep(item));
        return {
          ...previous,
          items: [...previous.items, ...fresh],
          nextCursor: page.next_cursor,
          loadingMore: false,
        };
      });
    } catch (error) {
      if (run !== generation.current) return;
      setState((previous) => ({ ...previous, loadingMore: false, error }));
    }
  }, [api, request, keep, state.nextCursor, state.loadingMore]);

  const upsert = useCallback(
    (media: Media) => {
      setState((previous) => {
        const index = previous.items.findIndex((item) => item.id === media.id);
        if (index === -1) {
          // A new file (finished upload) is shown only if it matches the search and filters.
          if (!matchesLibraryQuery(media, current)) return previous;
          return { ...previous, items: [media, ...previous.items] };
        }
        const items = [...previous.items];
        items[index] = media;
        return { ...previous, items };
      });
    },
    [current],
  );

  const remove = useCallback((id: string) => {
    setState((previous) => ({ ...previous, items: previous.items.filter((item) => item.id !== id) }));
  }, []);

  return { ...state, reload: loadFirst, loadMore, upsert, remove };
}
