/**
 * Types of the media library and background job endpoints, aliased from the
 * generated OpenAPI types (src/types/api.generated.ts, from contracts/openapi.json).
 * Every other module imports media types from this file only.
 */
import type { components, operations } from "./api.generated";

type Schemas = components["schemas"];
type ListQuery = NonNullable<operations["list_media_api_v1_media_get"]["parameters"]["query"]>;

export type Media = Schemas["Media"];
export type MediaStatus = Media["status"];
export type PreviewReason = NonNullable<Media["preview"]["reason"]>;
/** ?kind= of GET /api/v1/media (from content_type). */
export type MediaListKind = NonNullable<ListQuery["kind"]>;
/** ?sort= of GET /api/v1/media (created_desc by default). */
export type MediaListSort = NonNullable<ListQuery["sort"]>;
/** POST /api/v1/media */
export type MediaCreate = Schemas["MediaCreate"];
/** 201 of POST /api/v1/media */
export type MediaCreated = Schemas["MediaCreated"];
/** GET /api/v1/media */
export type MediaList = Schemas["MediaList"];
/** 202 of POST /api/v1/media/{id}/complete */
export type MediaCompleted = Schemas["MediaCompleted"];
export type UploadTarget = Schemas["UploadTarget"];
/** GET /api/v1/media/{id}/upload-status */
export type UploadStatus = Schemas["UploadStatus"];
/** 200 of PUT <signed upload URL> */
export type UploadProgress = Schemas["UploadProgress"];
/** GET /api/v1/media/{id}/download and /thumbnail */
export type SignedLink = Schemas["SignedLink"];
/** GET /api/v1/jobs/{id} */
export type Job = Schemas["Job"];
export type JobStatus = Job["status"];
export type JobError = Schemas["JobError"];

/** Error codes of the media and job endpoints (backend/app/api/routes/media.py, jobs.py). */
export type MediaErrorCode =
  | "unsupported_media_type"
  | "file_too_large"
  | "invalid_signature"
  | "offset_mismatch"
  | "upload_incomplete"
  | "upload_closed"
  | "checksum_mismatch"
  | "content_type_mismatch"
  | "invalid_content_range"
  | "range_not_satisfiable"
  | "media_not_ready"
  | "thumbnail_not_ready"
  | "invalid_cursor"
  | "cursor_sort_mismatch"
  | "invalid_if_match"
  | "version_conflict"
  | "job_not_cancellable"
  | "project_not_found"
  | "not_found";

/**
 * Types accepted by the backend allowlist (ALLOWED_CONTENT_TYPES in
 * backend/app/services/media.py). The server stays the authority: a type
 * outside this list is still sent and answered with 415.
 */
export const ALLOWED_MEDIA_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/tiff",
  // Camera RAW: stored as is, never decoded on the server (preview reason "raw").
  "image/x-adobe-dng",
  "image/x-canon-cr2",
  "image/x-canon-cr3",
  "image/x-nikon-nef",
  "image/x-sony-arw",
  "image/x-fuji-raf",
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/wav",
  "audio/x-wav",
  "audio/flac",
  "audio/ogg",
] as const;

export type AllowedMediaType = (typeof ALLOWED_MEDIA_TYPES)[number];

export const MEDIA_STATUSES: readonly MediaStatus[] = ["pending_upload", "processing", "ready", "failed"];
export const FINAL_JOB_STATUSES: readonly JobStatus[] = ["succeeded", "failed", "cancelled"];
