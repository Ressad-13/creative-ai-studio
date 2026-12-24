/**
 * Types of the photo studio endpoints, aliased from the generated OpenAPI
 * types (src/types/api.generated.ts). The photo edit state is
 * GET /api/v1/projects/{id}/photo-state.
 *
 * The parameters of the photo.* operations are not OpenAPI components (the
 * backend validates them inside the free-form `parameters` object of
 * POST .../operations, backend/app/schemas/operations_photo.py): their
 * definitions live in the operation registry of the studio
 * (src/modules/photo-studio/model/operations.ts).
 */
import type { components } from "./api.generated";

type Schemas = components["schemas"];

export type PhotoState = Schemas["PhotoState"];
export type PhotoAdjustState = Schemas["PhotoAdjustState"];
export type PhotoCropState = Schemas["PhotoCropState"];
export type PhotoRotationState = Schemas["PhotoRotationState"];
export type PhotoFlipState = Schemas["PhotoFlipState"];
export type PhotoCurvesState = Schemas["PhotoCurvesState"];
export type PhotoLevelsState = Schemas["PhotoLevelsState"];
export type PhotoHslState = Schemas["PhotoHslState"];
export type PhotoHslRangeState = Schemas["PhotoHslRangeState"];
export type PhotoDetailState = Schemas["PhotoDetailState"];
export type PhotoVignetteState = Schemas["PhotoVignetteState"];
export type PhotoGradeState = Schemas["PhotoGradeState"];
export type PhotoGradeWheelState = Schemas["PhotoGradeWheelState"];
export type PhotoLutState = Schemas["PhotoLutState"];
export type PhotoLayerState = Schemas["PhotoLayerState"];
export type PhotoLayerMaskState = Schemas["PhotoLayerMaskState"];
export type PhotoMaskStrokeState = Schemas["PhotoMaskStrokeState"];

/** Contract version of the photo state this client understands. */
export const PHOTO_STATE_SCHEMA_VERSION = 1;

/** Error codes of the photo endpoints (backend/app/api/routes/projects.py). */
export type PhotoErrorCode =
  | "not_a_photo_project"
  | "invalid_operation_parameters"
  | "unknown_operation_type"
  | "media_not_found"
  | "media_not_an_image"
  | "media_not_ready";
