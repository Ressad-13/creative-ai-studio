"""Project and version request and response models (PRJ-001, PRJ-016)."""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.schemas.base import ResponseModel

ProjectKind = Literal["photo", "video", "audio", "mixed"]

Name = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
    Field(description="1 to 200 characters, surrounding whitespace removed."),
]


class ProjectCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Name
    kind: ProjectKind


class ProjectUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Name | None = None


class ProjectDuplicate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Name | None = Field(
        default=None, description='Name of the copy; defaults to "<name> (copy)".'
    )


class Project(ResponseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    kind: ProjectKind
    created_at: datetime
    updated_at: datetime
    version: int = Field(description="Send it in If-Match to update the project.")
    head_sequence: int = Field(description="Sequence of the last operation; 0 when none.")
    deleted_at: datetime | None = Field(description="Set while the project is in the trash.")


class ProjectPage(ResponseModel):
    items: list[Project]
    next_cursor: str | None


class ProjectVersionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Name


class ProjectVersion(ResponseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    project_id: uuid.UUID
    name: str
    sequence: int = Field(description="Head sequence of the project when the version was made.")
    created_at: datetime


class ProjectVersionPage(ResponseModel):
    items: list[ProjectVersion]
    next_cursor: str | None
