/**
 * Centralized, non-secret application configuration.
 *
 * Only NEXT_PUBLIC_* variables may be read here because this module is
 * bundled for the browser. Secrets (API keys, database credentials) belong
 * to the future backend and must never be referenced from frontend code.
 */
export const appConfig = {
  name: process.env.NEXT_PUBLIC_APP_NAME?.trim() || "Creative AI Studio",
  shortName: "CAS",
  description:
    "Professional AI-powered photo editing, video creation, generation and post-production platform.",
  version: "0.1.0",
  /** Current roadmap phase (ROADMAP.md). */
  roadmapPhase: 1,
  repositoryUrl: "https://github.com/Ressad-13/creative-ai-studio",
  /**
   * Base URL of the FastAPI backend, called directly by the browser.
   * NEXT_PUBLIC_* values are inlined at build time: rebuild after changing it.
   */
  apiBaseUrl: (process.env.NEXT_PUBLIC_API_URL?.trim() || "http://localhost:8000").replace(/\/+$/, ""),
  /** Client-side timeout for API requests, in milliseconds. */
  apiTimeoutMs: 5000,
} as const;
