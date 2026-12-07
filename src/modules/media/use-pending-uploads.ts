"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaApi } from "@/services/media/media-api";
import { listPendingUploads } from "@/services/media/resume";
import type { Media } from "@/types/media";

export interface PendingUploadsState {
  status: "loading" | "ready" | "error";
  items: Media[];
  /** False when only part of the library could be scanned (backend without ?status=). */
  complete: boolean;
  error: unknown;
}

/** The user's unfinished uploads (MED-016), loaded once the page knows its project filter. */
export function usePendingUploads(api: MediaApi, projectId: string | null, enabled: boolean) {
  const [state, setState] = useState<PendingUploadsState>({ status: "loading", items: [], complete: true, error: null });
  const generation = useRef(0);

  const load = useCallback(async () => {
    const current = ++generation.current;
    setState((previous) => ({ ...previous, status: "loading", error: null }));
    try {
      const { items, complete } = await listPendingUploads(api, { projectId });
      if (current !== generation.current) return;
      setState({ status: "ready", items, complete, error: null });
    } catch (error) {
      if (current !== generation.current) return;
      setState((previous) => ({ ...previous, status: "error", error }));
    }
  }, [api, projectId]);

  useEffect(() => {
    if (!enabled) return;
    void load();
    return () => {
      generation.current += 1;
    };
  }, [enabled, load]);

  const remove = useCallback((id: string) => {
    setState((previous) => ({ ...previous, items: previous.items.filter((item) => item.id !== id) }));
  }, []);

  return { ...state, reload: load, remove };
}
