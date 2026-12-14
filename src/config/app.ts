import { resolveApiBaseUrl } from "./api-url";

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
   * localhost:8000 is used only outside production; a production build
   * without NEXT_PUBLIC_API_URL fails (next.config.ts).
   */
  apiBaseUrl:
    // GitHub Pages build: the backend runs on the device, behind the service
    // worker of this very site (src/lib/local-runtime/bridge.ts).
    process.env.NEXT_PUBLIC_LOCAL_RUNTIME === "1" && typeof window !== "undefined"
      ? `${window.location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/__api`
      : resolveApiBaseUrl(
          process.env.NEXT_PUBLIC_API_URL,
          // Literal on purpose: NODE_ENV is inlined, so production bundles drop it.
          process.env.NODE_ENV === "production" ? undefined : "http://localhost:8000",
        ),
  /** Client-side timeout for API requests, in milliseconds. */
  apiTimeoutMs: 5000,
} as const;
