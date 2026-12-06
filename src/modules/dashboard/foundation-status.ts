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
  { label: "Python FastAPI backend", done: false },
  { label: "PostgreSQL and Redis", done: false },
  { label: "Authentication", done: false },
  { label: "Automated tests (Vitest, Playwright)", done: false },
  { label: "Docker development environment", done: false },
];
