import type {
  Job,
  Media,
  MediaCompleted,
  MediaCreated,
  MediaList,
  SignedLink,
  UploadProgress,
  UploadStatus,
  UploadTarget,
} from "@/types/media";

/**
 * Runtime validation of the media and job responses. Each parser throws on an
 * unexpected shape; the API client turns that into an `invalid_response` error.
 */
type Json = Record<string, unknown>;

function record(value: unknown, what: string): Json {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError(`${what} : pas un objet`);
  return value as Json;
}

function str(body: Json, key: string): string {
  if (typeof body[key] !== "string") throw new TypeError(`${key} : pas un texte`);
  return body[key] as string;
}

function int(body: Json, key: string): number {
  if (typeof body[key] !== "number" || !Number.isInteger(body[key])) throw new TypeError(`${key} : pas un entier`);
  return body[key] as number;
}

function nullableInt(body: Json, key: string): number | null {
  return body[key] === null || body[key] === undefined ? null : int(body, key);
}

function nullableStr(body: Json, key: string): string | null {
  return body[key] === null || body[key] === undefined ? null : str(body, key);
}

const mediaStatuses = new Set(["pending_upload", "processing", "ready", "failed"]);
const jobStatuses = new Set(["queued", "running", "succeeded", "failed", "cancelled"]);

/** Why a media failed (its latest failed job); null when it did not fail. Absent on older servers. */
function mediaFailure(body: Json): Media["error"] {
  const value = body.error;
  if (value === undefined || value === null) return null;
  const failure = record(value, "error");
  return { code: str(failure, "code"), message: str(failure, "message") };
}

const previewStatuses = new Set(["available", "pending", "unavailable", "failed"]);
const previewReasons = new Set([
  "heic",
  "raw",
  "video",
  "audio",
  "unsupported_format",
  "processing_failed",
  "not_generated",
]);
const thumbnailTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/tiff"]);
/** Camera RAW types (RAW_CONTENT_TYPES in backend/app/schemas/media.py). */
export const RAW_MEDIA_TYPES: ReadonlySet<string> = new Set([
  "image/x-adobe-dng",
  "image/x-canon-cr2",
  "image/x-canon-cr3",
  "image/x-nikon-nef",
  "image/x-sony-arw",
  "image/x-fuji-raf",
]);

/** Same rules as the server (app.schemas.media.media_preview), for a backend that predates `preview`. */
export function derivePreview(contentType: string, status: string, thumbnailAvailable: boolean): Media["preview"] {
  if (thumbnailAvailable) return { status: "available", reason: null };
  if (!thumbnailTypes.has(contentType)) {
    const reason =
      contentType === "image/heic" || contentType === "image/heif"
        ? "heic"
        : RAW_MEDIA_TYPES.has(contentType)
          ? "raw"
          : contentType.startsWith("video/")
          ? "video"
          : contentType.startsWith("audio/")
            ? "audio"
            : "unsupported_format";
    return { status: "unavailable", reason };
  }
  if (status === "failed") return { status: "failed", reason: "processing_failed" };
  if (status === "pending_upload" || status === "processing") return { status: "pending", reason: null };
  return { status: "unavailable", reason: "not_generated" };
}

function mediaPreview(body: Json, contentType: string, status: string, thumbnailAvailable: boolean): Media["preview"] {
  if (body.preview === undefined) return derivePreview(contentType, status, thumbnailAvailable);
  const preview = record(body.preview, "preview");
  const previewStatus = str(preview, "status");
  if (!previewStatuses.has(previewStatus)) throw new TypeError("preview.status: unknown value");
  const reason = nullableStr(preview, "reason");
  if (reason !== null && !previewReasons.has(reason)) throw new TypeError("preview.reason: unknown value");
  return { status: previewStatus, reason } as Media["preview"];
}

const metadataSources = new Set(["server", "client"]);

/** Who measured width/height/duration: the server, the client, or nobody yet (null; also for an older backend). */
function metadataSource(body: Json): Media["metadata_source"] {
  if (body.metadata_source === undefined || body.metadata_source === null) return null;
  const value = str(body, "metadata_source");
  if (!metadataSources.has(value)) throw new TypeError("metadata_source: unknown value");
  return value as Media["metadata_source"];
}

export function parseMedia(value: unknown): Media {
  const body = record(value, "media");
  const status = str(body, "status");
  if (!mediaStatuses.has(status)) throw new TypeError("status: unknown value");
  if (typeof body.thumbnail_available !== "boolean") throw new TypeError("thumbnail_available : pas un booléen");
  return {
    id: str(body, "id"),
    project_id: nullableStr(body, "project_id"),
    filename: str(body, "filename"),
    content_type: str(body, "content_type"),
    size_bytes: int(body, "size_bytes"),
    checksum_sha256: str(body, "checksum_sha256"),
    status: status as Media["status"],
    received_bytes: int(body, "received_bytes"),
    width: nullableInt(body, "width"),
    height: nullableInt(body, "height"),
    duration_ms: nullableInt(body, "duration_ms"),
    thumbnail_available: body.thumbnail_available,
    created_at: str(body, "created_at"),
    updated_at: str(body, "updated_at"),
    version: int(body, "version"),
    error: mediaFailure(body),
    metadata_source: metadataSource(body),
    preview: mediaPreview(body, str(body, "content_type"), status, body.thumbnail_available),
  };
}

export function parseUploadTarget(value: unknown): UploadTarget {
  const body = record(value, "upload");
  const chunkSize = int(body, "chunk_size");
  if (chunkSize <= 0) throw new TypeError("chunk_size: not positive");
  if (body.method !== "PUT") throw new TypeError("method: not PUT");
  return { url: str(body, "url"), method: "PUT", expires_at: str(body, "expires_at"), chunk_size: chunkSize };
}

export function parseMediaCreated(value: unknown): MediaCreated {
  const body = record(value, "created");
  return { media: parseMedia(body.media), upload: parseUploadTarget(body.upload) };
}

export function parseMediaList(value: unknown): MediaList {
  const body = record(value, "list");
  if (!Array.isArray(body.items)) throw new TypeError("items : pas une liste");
  return { items: body.items.map(parseMedia), next_cursor: nullableStr(body, "next_cursor") };
}

export function parseMediaCompleted(value: unknown): MediaCompleted {
  const body = record(value, "completed");
  return { media: parseMedia(body.media), job_id: str(body, "job_id") };
}

export function parseUploadStatus(value: unknown): UploadStatus {
  const body = record(value, "upload status");
  return {
    received_bytes: int(body, "received_bytes"),
    size_bytes: int(body, "size_bytes"),
    upload: body.upload === null || body.upload === undefined ? null : parseUploadTarget(body.upload),
  };
}

export function parseUploadProgress(value: unknown): UploadProgress {
  return { received_bytes: int(record(value, "progress"), "received_bytes") };
}

export function parseSignedLink(value: unknown): SignedLink {
  const body = record(value, "link");
  return { url: str(body, "url"), expires_at: str(body, "expires_at") };
}

export function parseJob(value: unknown): Job {
  const body = record(value, "job");
  const status = str(body, "status");
  if (!jobStatuses.has(status)) throw new TypeError("status: unknown value");
  let error: Job["error"] = null;
  if (body.error !== null && body.error !== undefined) {
    const raw = record(body.error, "job error");
    error = { code: str(raw, "code"), message: str(raw, "message") };
  }
  return {
    id: str(body, "id"),
    type: str(body, "type"),
    status: status as Job["status"],
    progress: int(body, "progress"),
    attempts: int(body, "attempts"),
    max_attempts: int(body, "max_attempts"),
    result: body.result === null || body.result === undefined ? null : record(body.result, "result"),
    error,
    created_at: str(body, "created_at"),
    updated_at: str(body, "updated_at"),
  };
}
