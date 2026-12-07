/** URLs of the photo studio pages (the e2e tests use the same constants). */
export const photoRoutes = {
  list: "/photo-studio",
  editor: (projectId: string) => `/photo-studio/${encodeURIComponent(projectId)}`,
} as const;
