"""Background job response models."""

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import ConfigDict, Field

from app.schemas.base import ResponseModel

JobStatus = Literal["queued", "running", "succeeded", "failed", "cancelled"]


class JobError(ResponseModel):
    code: str
    message: str


class Job(ResponseModel):
    model_config = ConfigDict(
        from_attributes=True, json_schema_serialization_defaults_required=True
    )

    id: uuid.UUID
    type: str
    status: JobStatus
    progress: int = Field(ge=0, le=100)
    attempts: int
    max_attempts: int
    result: dict[str, Any] | None
    error: JobError | None
    created_at: datetime
    updated_at: datetime
