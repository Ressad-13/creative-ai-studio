"""Saved generation presets (prompt + parameters), reused in the AI Generation Studio."""

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import ConfigDict, Field, StringConstraints, model_validator

from app.models.generation_presets import PRESET_NAME_MAX_LENGTH
from app.schemas.base import RequestModel, ResponseModel
from app.schemas.generation import GenerationKind, ImageParameters, Prompt, VideoParameters

PresetName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=PRESET_NAME_MAX_LENGTH),
]


def validated_parameters(kind: str, parameters: dict[str, Any]) -> dict[str, Any]:
    model = ImageParameters if kind == "image" else VideoParameters
    return model.model_validate(parameters).model_dump(mode="json", exclude_none=True)


class GenerationPresetCreate(RequestModel):
    model_config = ConfigDict(extra="forbid")

    name: PresetName
    kind: GenerationKind = "image"
    prompt: Prompt
    parameters: dict[str, Any] = Field(
        default_factory=dict,
        description="Parameters of the kind (same rules as POST /api/v1/generations).",
    )

    @model_validator(mode="after")
    def _check_parameters(self) -> "GenerationPresetCreate":
        self.parameters = validated_parameters(self.kind, self.parameters)
        return self


class GenerationPresetUpdate(RequestModel):
    model_config = ConfigDict(extra="forbid")

    name: PresetName | None = None
    prompt: Prompt | None = None
    parameters: dict[str, Any] | None = None


class GenerationPreset(ResponseModel):
    id: uuid.UUID
    name: str
    kind: Literal["image", "video"]
    prompt: str
    parameters: dict[str, Any]
    created_at: datetime
    updated_at: datetime


class GenerationPresetList(ResponseModel):
    items: list[GenerationPreset]
