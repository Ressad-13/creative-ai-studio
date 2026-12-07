"""AI generation request and response models (G1, G2)."""

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.models.generation import PROMPT_MAX_LENGTH
from app.schemas.base import RequestModel, ResponseModel

GenerationKind = Literal["image", "video"]
GenerationStatus = Literal["queued", "running", "succeeded", "failed", "cancelled"]
AspectRatio = Literal["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16", "21:9"]

MAX_INPUT_MEDIA = 4
NEGATIVE_PROMPT_MAX_LENGTH = 1000

Prompt = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=PROMPT_MAX_LENGTH),
    Field(description=f"1 to {PROMPT_MAX_LENGTH} characters, surrounding whitespace removed."),
]
NegativePrompt = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=NEGATIVE_PROMPT_MAX_LENGTH),
    Field(description="What the output should avoid."),
]
Seed = Annotated[
    int, Field(ge=0, le=2**32 - 1, description="Same seed and parameters: reproducible output.")
]
Steps = Annotated[int, Field(ge=1, le=150, description="Sampling steps.")]
Guidance = Annotated[float, Field(ge=0, le=30, description="Prompt guidance scale.")]


class _SizeParameters(BaseModel):
    """Either width and height together, or an aspect ratio, or neither (engine default)."""

    model_config = ConfigDict(extra="forbid")

    aspect_ratio: AspectRatio | None = None

    @model_validator(mode="after")
    def _size_or_ratio(self) -> "_SizeParameters":
        width = getattr(self, "width", None)
        height = getattr(self, "height", None)
        if (width is None) != (height is None):
            raise ValueError("width and height must be given together.")
        if width is not None and self.aspect_ratio is not None:
            raise ValueError("Give either width and height or aspect_ratio, not both.")
        return self


class ImageParameters(_SizeParameters):
    width: int | None = Field(default=None, ge=64, le=2048, multiple_of=8)
    height: int | None = Field(default=None, ge=64, le=2048, multiple_of=8)
    steps: Steps | None = None
    seed: Seed | None = None
    guidance_scale: Guidance | None = None
    negative_prompt: NegativePrompt | None = None


class VideoParameters(_SizeParameters):
    width: int | None = Field(default=None, ge=64, le=1920, multiple_of=8)
    height: int | None = Field(default=None, ge=64, le=1920, multiple_of=8)
    duration_ms: int | None = Field(
        default=None, ge=500, le=30_000, description="Length of the video (0.5 to 30 s)."
    )
    fps: int | None = Field(default=None, ge=1, le=60)
    steps: Steps | None = None
    seed: Seed | None = None
    guidance_scale: Guidance | None = None
    negative_prompt: NegativePrompt | None = None


InputMediaIds = Annotated[
    list[uuid.UUID],
    Field(
        max_length=MAX_INPUT_MEDIA,
        description=(
            f"Up to {MAX_INPUT_MEDIA} distinct media of the caller, ready (for example a "
            "reference image). Image generation takes images; video generation takes images "
            "or videos."
        ),
    ),
]


class _GenerationCreate(RequestModel):
    model_config = ConfigDict(extra="forbid")

    prompt: Prompt
    input_media_ids: InputMediaIds = Field(default_factory=list)
    project_id: uuid.UUID | None = Field(
        default=None, description="One of the caller's projects (not in the trash)."
    )

    @model_validator(mode="after")
    def _distinct_inputs(self) -> "_GenerationCreate":
        if len(set(self.input_media_ids)) != len(self.input_media_ids):
            raise ValueError("input_media_ids must be distinct.")
        return self


class ImageGenerationCreate(_GenerationCreate):
    kind: Literal["image"]
    parameters: ImageParameters = Field(default_factory=ImageParameters)


class VideoGenerationCreate(_GenerationCreate):
    kind: Literal["video"]
    parameters: VideoParameters = Field(default_factory=VideoParameters)


GenerationCreate = Annotated[
    ImageGenerationCreate | VideoGenerationCreate, Field(discriminator="kind")
]


class GenerationError(ResponseModel):
    code: str = Field(
        description=(
            "For example generation_engine_unavailable, input_media_unavailable, "
            "invalid_engine_output, or an engine-specific code."
        )
    )
    message: str


class Generation(ResponseModel):
    id: uuid.UUID
    kind: GenerationKind
    prompt: str
    parameters: dict[str, Any] = Field(description="The validated parameters, as sent.")
    input_media_ids: list[uuid.UUID]
    project_id: uuid.UUID | None
    engine: str = Field(description="Engine that accepted the request.")
    status: GenerationStatus = Field(description="Status of its job.")
    progress: int = Field(
        ge=0, le=100, description="Progress reported by the engine (never estimated)."
    )
    result_media_id: uuid.UUID | None = Field(
        description="The produced media (in the caller's library) once succeeded."
    )
    error: GenerationError | None
    job_id: uuid.UUID
    created_at: datetime
    updated_at: datetime


class GenerationList(ResponseModel):
    items: list[Generation]
    next_cursor: str | None


class GenerationEngineInfo(ResponseModel):
    name: str
    kinds: list[GenerationKind]


class GenerationCapabilities(ResponseModel):
    available_kinds: list[GenerationKind] = Field(
        description=(
            "Kinds that can be generated on this server; empty when no engine is "
            "configured (show 'not available on this server')."
        )
    )
    engines: list[GenerationEngineInfo] = Field(
        description="Configured engines (at most one for now); empty by default."
    )
