"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaApi } from "@/services/media/media-api";
import type { Media } from "@/types/media";

export const PAGE_SIZE = 24;

export interface MediaListState {
  items: Media[];
  nextCursor: string | null;
  status: "loading" | "ready" | "error";
  loadingMore: boolean;
  error: unknown;
}

/**
 * Cursor-paginated list of the user's media (GET /api/v1/media, newest first),
 * optionally filtered by project. `upsert` and `remove` keep it in step with
 * uploads and deletions without reloading every page.
 */
export function useMediaList(api: MediaApi, projectId: string | null, enabled: boolean) {
  const [state, setState] = useState<MediaListState>({
    items: [],
    nextCursor: null,
    status: "loading",
    loadingMore: false,
    error: null,
  });
  const generation = useRef(0);

  const loadFirst = useCallback(async () => {
    const current = ++generation.current;
    setState((previous) => ({ ...previous, status: "loading", error: null }));
    try {
      const page = await api.list({ projectId, limit: PAGE_SIZE });
      if (current !== generation.current) return;
      setState({ items: page.items, nextCursor: page.next_cursor, status: "ready", loadingMore: false, error: null });
    } catch (error) {
      if (current !== generation.current) return;
      setState((previous) => ({ ...previous, status: "error", error }));
    }
  }, [api, projectId]);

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
    const current = generation.current;
    setState((previous) => ({ ...previous, loadingMore: true, error: null }));
    try {
      const page = await api.list({ projectId, limit: PAGE_SIZE, cursor });
      if (current !== generation.current) return;
      setState((previous) => {
        const known = new Set(previous.items.map((item) => item.id));
        return {
          ...previous,
          items: [...previous.items, ...page.items.filter((item) => !known.has(item.id))],
          nextCursor: page.next_cursor,
          loadingMore: false,
        };
      });
    } catch (error) {
      if (current !== generation.current) return;
      setState((previous) => ({ ...previous, loadingMore: false, error }));
    }
  }, [api, projectId, state.nextCursor, state.loadingMore]);

  const upsert = useCallback((media: Media) => {
    setState((previous) => {
      const index = previous.items.findIndex((item) => item.id === media.id);
      if (index === -1) return { ...previous, items: [media, ...previous.items] };
      const items = [...previous.items];
      items[index] = media;
      return { ...previous, items };
    });
  }, []);

  const remove = useCallback((id: string) => {
    setState((previous) => ({ ...previous, items: previous.items.filter((item) => item.id !== id) }));
  }, []);

  return { ...state, reload: loadFirst, loadMore, upsert, remove };
}
