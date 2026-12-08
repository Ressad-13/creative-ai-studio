/**
 * Types of the audio studio endpoints, aliased from the generated OpenAPI
 * types (src/types/api.generated.ts). The audio edit state is
 * GET /api/v1/projects/{id}/audio-state.
 *
 * The parameters of the audio.* operations are not OpenAPI components (the
 * backend validates them inside the free-form `parameters` object of
 * POST .../operations, backend/app/schemas/operations_audio.py): their
 * definitions live in the operation registry of the studio
 * (src/modules/audio-studio/model/operations.ts).
 */
import type { components } from "./api.generated";

type Schemas = components["schemas"];

export type AudioState = Schemas["AudioState"];
export type AudioFadeState = Schemas["AudioFadeState"];
export type AudioTrimState = Schemas["AudioTrimState"];
export type AudioRegionState = Schemas["AudioRegionState"];

/** Contract version of the audio state this client understands. */
export const AUDIO_STATE_SCHEMA_VERSION = 1;

/** Error codes of the audio operations (backend/app/services/projects_audio.py, operations_types.py). */
export type AudioErrorCode =
  | "not_an_audio_project"
  | "invalid_operation_parameters"
  | "unknown_operation_type"
  | "media_not_found"
  | "media_not_audio"
  | "media_not_ready"
  | "time_outside_media"
  | "region_not_found"
  | "too_many_regions";
