/**
 * Types of the video studio endpoints, aliased from the generated OpenAPI
 * types (src/types/api.generated.ts). The timeline is
 * GET /api/v1/projects/{id}/video-state.
 *
 * The parameters of the video.* operations are not OpenAPI components (the
 * backend validates them inside the free-form `parameters` object of
 * POST .../operations, backend/app/schemas/operations_video.py): they are
 * described by the operation builders of the studio
 * (src/modules/video-studio/model/operations.ts).
 */
import type { components } from "./api.generated";

type Schemas = components["schemas"];

export type VideoState = Schemas["VideoState"];
export type VideoClipState = Schemas["VideoClipState"];

/** Contract version of the video state this client understands. */
export const VIDEO_STATE_SCHEMA_VERSION = 1;

/** Limits of backend/app/schemas/operations_video.py. */
export const VIDEO_TRACK_COUNT = 8;
export const VIDEO_MAX_CLIPS = 500;
export const VIDEO_GAIN_DB_MIN = -60;
export const VIDEO_GAIN_DB_MAX = 12;
/** 24 h, the maximum of every time value (operations_parameters.MAX_TIME_MS). */
export const VIDEO_MAX_TIME_MS = 24 * 60 * 60 * 1000;

/** Error codes of the video operations (backend/app/services/projects_video.py, operations_types.py). */
export type VideoErrorCode =
  | "not_a_video_project"
  | "invalid_operation_parameters"
  | "unknown_operation_type"
  | "media_not_found"
  | "media_not_a_video"
  | "media_not_ready"
  | "time_outside_media"
  | "clip_not_found"
  | "clip_already_exists"
  | "time_outside_clip"
  | "too_many_clips";
