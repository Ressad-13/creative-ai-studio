"""Media library request and response models."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field

from app.schemas.base import RequestModel, ResponseModel

MediaStatus = Literal["pending_upload", "processing", "ready", "failed"]
# Library filters and sort orders (GET /api/v1/media).
MediaKind = Literal["image", "video", "audio"]
MediaSort = Literal["created_desc", "created_asc", "name_asc", "name_desc", "size_desc", "size_asc"]

# Formats the server makes a thumbnail for (the worker decodes them with Pillow).
# Other allowed formats (HEIC/HEIF, video, audio) are never decoded on the server:
# they are decoded on the client (iPhone, browser) and the original is kept as is.
THUMBNAIL_CONTENT_TYPES = frozenset({"image/jpeg", "image/png", "image/webp", "image/tiff"})

# Camera RAW originals: accepted for storage only, never decoded on the server
# (the device decodes them); the original is kept as is. The MIME types are the
# ones Apple platforms (Safari, iOS, macOS) report for these files.
RAW_CONTENT_TYPES = frozenset(
    {
        "image/x-adobe-dng",
        "image/x-canon-cr2",
        "image/x-canon-cr3",
        "image/x-nikon-nef",
        "image/x-sony-arw",
        "image/x-fuji-raf",
    }
)

PreviewStatus = Literal["available", "pending", "unavailable", "failed"]
PreviewReason = Literal[
    "heic", "raw", "video", "audio", "unsupported_format", "processing_failed", "not_generated"
]


class MediaPreview(ResponseModel):
    """Whether the server has a preview (thumbnail) of the media, and why not."""

    status: PreviewStatus = Field(
        description=(
            "available: a thumbnail exists. pending: it is being made. unavailable: the "
            "server makes no preview for this file (the original is kept). failed: "
            "processing failed."
        )
    )
    reason: PreviewReason | None = Field(
        description=(
            "Why there is no preview, null when available or pending. heic, video, audio: "
            "format not previewed on the server (the client decodes it); raw: camera RAW "
            "photo, never decoded on the server (decoded on the device, the original is "
            "kept); unsupported_format: "
            "another format without preview; processing_failed: the media failed; "
            "not_generated: no thumbnail was made for this image."
        )
    )


def media_preview(content_type: str, status: str, thumbnail_available: bool) -> MediaPreview:
    if thumbnail_available:
        return MediaPreview(status="available", reason=None)
    if content_type not in THUMBNAIL_CONTENT_TYPES:
        reason: PreviewReason
        if content_type in ("image/heic", "image/heif"):
            reason = "heic"
        elif content_type in RAW_CONTENT_TYPES:
            reason = "raw"
        elif content_type.startswith("video/"):
            reason = "video"
        elif content_type.startswith("audio/"):
            reason = "audio"
        else:
            reason = "unsupported_format"
        return MediaPreview(status="unavailable", reason=reason)
    if status == "failed":
        return MediaPreview(status="failed", reason="processing_failed")
    if status in ("pending_upload", "processing"):
        return MediaPreview(status="pending", reason=None)
    return MediaPreview(status="unavailable", reason="not_generated")


MetadataSource = Literal["server", "client"]

# Limits of client-reported metadata (PATCH /api/v1/media/{id}/metadata).
MAX_REPORTED_DURATION_MS = 24 * 60 * 60 * 1000
MAX_REPORTED_DIMENSION = 65_535


class MediaMetadataUpdate(RequestModel):
    """Metadata the owner's client read while decoding the file on the device.

    Omitted (or null) fields are left unchanged. Ranges only are checked: the
    server does not decode these formats, so it cannot verify the values.
    """

    model_config = ConfigDict(extra="forbid")

    duration_ms: int | None = Field(
        default=None,
        ge=1,
        le=MAX_REPORTED_DURATION_MS,
        description="Duration in milliseconds (video and audio; at most 24 hours).",
    )
    width: int | None = Field(
        default=None,
        ge=1,
        le=MAX_REPORTED_DIMENSION,
        description="Displayed width in pixels (video, HEIC/HEIF); sent with height.",
    )
    height: int | None = Field(
        default=None,
        ge=1,
        le=MAX_REPORTED_DIMENSION,
        description="Displayed height in pixels (video, HEIC/HEIF); sent with width.",
    )


class MediaCreate(BaseModel):
    # Not a RequestModel: the filename is sanitized (NUL removed) by the media service.
    model_config = ConfigDict(extra="forbid")

    filename: str = Field(min_length=1, max_length=1024, description="Original file name.")
    content_type: str = Field(
        min_length=1,
        max_length=100,
        description="MIME type; must be in the allowlist (otherwise 415 unsupported_media_type).",
    )
    size_bytes: int = Field(gt=0, description="Exact size of the file in bytes.")
    checksum_sha256: str = Field(
        pattern=r"^[0-9a-fA-F]{64}$", description="SHA-256 of the whole file, hexadecimal."
    )
    project_id: uuid.UUID | None = None


class MediaFailure(ResponseModel):
    code: str = Field(
        description="For example checksum_mismatch, content_type_mismatch, invalid_image."
    )
    message: str


class Media(ResponseModel):
    model_config = ConfigDict(
        from_attributes=True, json_schema_serialization_defaults_required=True
    )

    id: uuid.UUID
    project_id: uuid.UUID | None
    filename: str
    content_type: str
    size_bytes: int
    checksum_sha256: str
    status: MediaStatus
    received_bytes: int
    width: int | None
    height: int | None
    duration_ms: int | None
    metadata_source: MetadataSource | None = Field(
        default=None,
        description=(
            "Who measured width, height and duration_ms: server (decoded by the server: "
            "JPEG, PNG, WebP, TIFF images, WAV duration), client (reported by the owner's "
            "client with PATCH /api/v1/media/{id}/metadata, range-checked only), or null "
            "when none is known."
        ),
    )
    thumbnail_available: bool
    error: MediaFailure | None = Field(
        default=None,
        description="Why the media failed (its latest failed processing job); null otherwise.",
    )
    created_at: datetime
    updated_at: datetime
    version: int

    @computed_field(description="Whether a preview exists, its status and why it is missing.")
    @property
    def preview(self) -> MediaPreview:
        return media_preview(self.content_type, self.status, self.thumbnail_available)


class UploadTarget(ResponseModel):
    url: str = Field(description="Signed URL; no bearer token is needed.")
    method: Literal["PUT"] = "PUT"
    expires_at: datetime
    chunk_size: int = Field(
        description=(
            "Maximum size of one request body (one Content-Range chunk); larger bodies "
            "answer 413 chunk_too_large."
        )
    )


class MediaCreated(ResponseModel):
    media: Media
    upload: UploadTarget


class UploadProgress(ResponseModel):
    received_bytes: int


class UploadStatus(ResponseModel):
    received_bytes: int
    size_bytes: int
    upload: UploadTarget | None = Field(
        default=None,
        description="A fresh signed upload target while the media waits for its content.",
    )


class MediaCompleted(ResponseModel):
    media: Media
    job_id: uuid.UUID


class MediaList(ResponseModel):
    items: list[Media]
    next_cursor: str | None


class SignedLink(ResponseModel):
    url: str
    expires_at: datetime
