/**
 * Contract of GET /health.
 * Mirrors backend/app/schemas/health.py; keep both in sync (checked at
 * runtime by parseHealthResponse and covered by backend tests).
 */
export type DependencyCheckStatus = "ok" | "error" | "not_configured";

export interface DependencyCheck {
  status: DependencyCheckStatus;
  latency_ms: number | null;
  detail: string | null;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  service: string;
  version: string;
  environment: string;
  /** When the backend ran the dependency checks (results are cached for a few seconds). */
  timestamp: string;
  checks: {
    database: DependencyCheck;
    redis: DependencyCheck;
  };
}
