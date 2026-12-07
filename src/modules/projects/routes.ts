/** URLs of the project pages, in one place (the e2e tests use the same constants). */
export const projectRoutes = {
  list: "/project-management",
  detail: (projectId: string) => `/project-management/${encodeURIComponent(projectId)}`,
} as const;
