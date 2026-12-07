"""Media library request and response models."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.base import ResponseModel

MediaStatus = Literal["pending_upload", "processing", "ready", "failed"]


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
    thumbnail_available: bool
    error: MediaFailure | None = Field(
        default=None,
        description="Why the media failed (its latest failed processing job); null otherwise.",
    )
    created_at: datetime
    updated_at: datetime
    version: int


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
