"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { ProjectsService } from "@/services/projects/projects-api";
import { PhotoEditSession, type PhotoEditSnapshot } from "./model/edit-session";

/** One edit session per mounted editor: loaded on mount, queued edits sent on unmount. */
export function usePhotoSession(service: ProjectsService, projectId: string): { session: PhotoEditSession; snapshot: PhotoEditSnapshot } {
  const [session] = useState(() => new PhotoEditSession({ projectId, backend: service }));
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
