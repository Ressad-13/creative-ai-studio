import type { DependencyCheck, HealthResponse } from "@/types/health";
import { apiGet } from "./client";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isDependencyCheck(value: unknown): value is DependencyCheck {
  return (
    isRecord(value) &&
    (value.status === "ok" || value.status === "error" || value.status === "not_configured") &&
    (value.latency_ms === null || typeof value.latency_ms === "number") &&
    (value.detail === null || typeof value.detail === "string")
  );
}

/** Runtime validation of the /health payload. Throws if the shape is unexpected. */
export function parseHealthResponse(body: unknown): HealthResponse {
  if (
    isRecord(body) &&
    (body.status === "ok" || body.status === "degraded") &&
    typeof body.service === "string" &&
    typeof body.version === "string" &&
    typeof body.environment === "string" &&
    typeof body.timestamp === "string" &&
    typeof body.uptime_seconds === "number" &&
    isRecord(body.checks) &&
    isDependencyCheck(body.checks.database) &&
    isDependencyCheck(body.checks.redis)
  ) {
    return body as unknown as HealthResponse;
  }
  throw new TypeError("Invalid /health response");
}

export function fetchHealth(signal?: AbortSignal) {
  return apiGet("/health", { signal, parse: parseHealthResponse });
}
