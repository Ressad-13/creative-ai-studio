/**
 * Factual checklist of the technical foundation shown on the dashboard.
 * Keep in sync with PROJECT_STATUS.md: only mark an item done once it exists
 * in the codebase and has been verified (type check, lint, production build).
 */
export interface FoundationItem {
  label: string;
  done: boolean;
}

export const foundationStatus: readonly FoundationItem[] = [
  { label: "Next.js App Router with React and strict TypeScript", done: true },
  { label: "Tailwind CSS design tokens (dark theme)", done: true },
  { label: "ESLint configuration", done: true },
  { label: "Responsive shell and navigation", done: true },
  { label: "Route-level loading and error boundaries", done: true },
  { label: "FastAPI backend with /health endpoint", done: true },
  { label: "Frontend to backend HTTP communication", done: true },
  { label: "PostgreSQL and Redis connectivity checks", done: true },
  { label: "Docker Compose development services", done: true },
  { label: "Automated tests (Pytest, Playwright end-to-end)", done: true },
  { label: "Authentication (roadmap stage 1B)", done: false },
];
