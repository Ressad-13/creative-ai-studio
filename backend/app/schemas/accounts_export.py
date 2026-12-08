"""Body of GET /api/v1/accounts/me/export: the account's own data, as JSON.

Metadata only: no file contents, no storage keys, no token or password hash.
"""

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from app.schemas.base import ResponseModel

EXPORT_FORMAT_VERSION = 1


class ExportedAccount(ResponseModel):
    id: uuid.UUID
    email: str
    display_name: str
    email_verified_at: datetime | None
    created_at: datetime
    updated_at: datetime
    version: int


class ExportedSession(ResponseModel):
    id: uuid.UUID
    device_label: str
    user_agent: str | None
    created_at: datetime
    last_used_at: datetime
    revoked_at: datetime | None
    current: bool


class ExportedProjectVersion(ResponseModel):
    id: uuid.UUID
    name: str
    sequence: int
    created_at: datetime


class ExportedProject(ResponseModel):
    id: uuid.UUID
    name: str
    kind: str
    version: int
    head_sequence: int
    operation_count: int
    versions: list[ExportedProjectVersion]
    deleted_at: datetime | None
    created_at: datetime
    updated_at: datetime


class ExportedMedia(ResponseModel):
    id: uuid.UUID
    project_id: uuid.UUID | None
    filename: str
    content_type: str
    size_bytes: int
    checksum_sha256: str
    status: str
    width: int | None
    height: int | None
    duration_ms: int | None
    created_at: datetime
    updated_at: datetime


class ExportedGeneration(ResponseModel):
    id: uuid.UUID
    project_id: uuid.UUID | None
    kind: str
    prompt: str
    parameters: dict[str, Any]
    input_media_ids: list[str]
    engine: str
    status: str | None = Field(description="Status of the generation's job.")
    result_media_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


class AccountExport(ResponseModel):
    format: Literal["creative-ai-studio.account-export"] = "creative-ai-studio.account-export"
    format_version: int = EXPORT_FORMAT_VERSION
    exported_at: datetime
    account: ExportedAccount
    sessions: list[ExportedSession]
    projects: list[ExportedProject]
    media: list[ExportedMedia]
    generations: list[ExportedGeneration]
