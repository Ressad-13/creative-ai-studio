/** URLs of the audio studio pages (the e2e tests use the same constants). */
export const audioRoutes = {
  list: "/audio-studio",
  editor: (projectId: string) => `/audio-studio/${encodeURIComponent(projectId)}`,
} as const;

/** Project kinds the audio studio edits (backend AUDIO_KINDS). */
export const AUDIO_PROJECT_KINDS = ["audio", "mixed"] as const;

export function isAudioProjectKind(kind: string): boolean {
  return (AUDIO_PROJECT_KINDS as readonly string[]).includes(kind);
}
