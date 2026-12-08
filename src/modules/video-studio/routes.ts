/** URLs of the video studio pages (the e2e tests use the same constants). */
export const videoRoutes = {
  list: "/video-studio",
  editor: (projectId: string) => `/video-studio/${encodeURIComponent(projectId)}`,
} as const;
