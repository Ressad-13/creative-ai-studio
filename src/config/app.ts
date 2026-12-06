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
} as const;
