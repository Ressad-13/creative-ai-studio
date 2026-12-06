/**
 * Contract of GET /health.
 *
 * These names are derived from the generated API types (api.generated.ts),
 * which come from the backend's OpenAPI contract (contracts/openapi.json).
 * Responses are still validated at runtime by parseHealthResponse.
 */
import type { components } from "./api.generated";

type Schemas = components["schemas"];

export type DependencyCheck = Schemas["DependencyCheck"];

export type DependencyCheckStatus = DependencyCheck["status"];

export type HealthResponse = Schemas["HealthResponse"];
