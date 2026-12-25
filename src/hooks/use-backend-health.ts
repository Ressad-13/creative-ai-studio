"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError } from "@/services/api/client";
import { fetchHealth } from "@/services/api/health";
import type { HealthResponse } from "@/types/health";

export type BackendHealthState =
  | { phase: "loading"; previous?: SettledState }
  | SettledState;

type SettledState =
  | { phase: "success"; data: HealthResponse; durationMs: number; checkedAt: Date }
  | { phase: "error"; error: ApiError; checkedAt: Date };

function toApiError(error: unknown): ApiError {
  return error instanceof ApiError ? error : new ApiError("network", "Erreur inattendue de l'app.");
}

/**
 * Queries the real backend /health endpoint on mount and on demand.
 * In-flight requests are cancelled on unmount or when a new check starts.
 */
export function useBackendHealth() {
  const [state, setState] = useState<BackendHealthState>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal).then(
      ({ data, durationMs }) => {
        setState({ phase: "success", data, durationMs, checkedAt: new Date() });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ phase: "error", error: toApiError(error), checkedAt: new Date() });
      },
    );
    return () => controller.abort();
  }, [attempt]);

  const refresh = useCallback(() => {
    setState((current) => ({
      phase: "loading",
      previous: current.phase === "loading" ? current.previous : current,
    }));
    setAttempt((value) => value + 1);
  }, []);

  return { state, refresh };
}
