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
export type VideoTrackState = Schemas["VideoTrackState"];
export type VideoTextState = Schemas["VideoTextState"];
export type VideoKeyframeState = Schemas["KeyframeState"];
export type VideoTransitionState = Schemas["VideoTransitionState"];
export type VideoEffectsState = Schemas["VideoEffectsState"];

/** Contract version of the video state this client understands. */
export const VIDEO_STATE_SCHEMA_VERSION = 1;

/** Limits of backend/app/schemas/operations_video.py. */
/** Tracks 0..7 are video tracks (0 on top), 8..15 audio tracks. */
export const VIDEO_VIDEO_TRACK_COUNT = 8;
export const VIDEO_FIRST_AUDIO_TRACK = 8;
export const VIDEO_TRACK_COUNT = 16;
export const VIDEO_MAX_CLIPS = 500;
export const VIDEO_MAX_TEXTS = 2000;
export const VIDEO_MAX_TEXT_LENGTH = 1000;
export const VIDEO_MAX_IMPORT_ITEMS = 500;
export const VIDEO_MAX_TRANSITION_MS = 10_000;
export const VIDEO_MAX_KEYFRAMES = 64;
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
  | "too_many_clips"
  | "audio_on_video_track"
  | "text_not_found"
  | "text_already_exists"
  | "too_many_texts";
