/**
 * Types of the AI generation endpoints (/api/v1/generations), aliased from the
 * generated OpenAPI types (src/types/api.generated.ts).
 */
import type { components } from "./api.generated";

type Schemas = components["schemas"];

export type Generation = Schemas["Generation"];
export type GenerationKind = Generation["kind"];
export type GenerationStatus = Generation["status"];
export type GenerationList = Schemas["GenerationList"];
export type GenerationCapabilities = Schemas["GenerationCapabilities"];
export type GenerationEngineInfo = Schemas["GenerationEngineInfo"];
export type GenerationErrorBody = Schemas["GenerationError"];
/** POST /api/v1/generations with kind "image". */
export type ImageGenerationCreate = Schemas["ImageGenerationCreate"];
export type ImageParameters = Schemas["ImageParameters"];

export const GENERATION_KINDS = ["image", "video"] as const satisfies readonly GenerationKind[];
export const GENERATION_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled"] as const satisfies readonly GenerationStatus[];

/** Error codes of the generation endpoints (backend/app/services/generation.py). */
export type GenerationErrorCode =
  | "generation_engine_unavailable"
  | "generation_not_cancellable"
  | "idempotency_key_reused"
  | "input_media_unsupported"
  | "invalid_cursor"
  | "media_not_found"
  | "media_not_ready"
  | "project_not_found"
  | "not_found";
