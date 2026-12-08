"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { ProjectsService } from "@/services/projects/projects-api";
import { AudioEditSession, type AudioEditSnapshot } from "./model/edit-session";

/** One edit session per mounted editor: loaded on mount, queued edits sent on unmount. */
export function useAudioSession(service: ProjectsService, projectId: string): { session: AudioEditSession; snapshot: AudioEditSnapshot } {
  const [session] = useState(() => new AudioEditSession({ projectId, backend: service }));
  useEffect(() => {
    const controller = new AbortController();
    void session.load(controller.signal);
    return () => {
      controller.abort();
      session.dispose();
    };
  }, [session]);
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  return { session, snapshot };
}
