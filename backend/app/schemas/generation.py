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
            raise ValueError("width et height doivent être donnés ensemble.")
        if width is not None and self.aspect_ratio is not None:
            raise ValueError("Donne soit width et height, soit aspect_ratio, pas les deux.")
        return self


class ImageParameters(_SizeParameters):
    width: int | None = Field(default=None, ge=64, le=2048, multiple_of=8)
    height: int | None = Field(default=None, ge=64, le=2048, multiple_of=8)
    steps: Steps | None = None
    seed: Seed | None = None
    guidance_scale: Guidance | None = None
    negative_prompt: NegativePrompt | None = None
    strength: float | None = Field(
        default=None,
        ge=0.05,
        le=1.0,
        description=(
            "Image-to-image only: how far the result may move away from the reference image "
            "(low keeps it close)."
        ),
    )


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


MAX_STYLE_REFERENCES = 2
ProviderName = Annotated[
    str,
    StringConstraints(min_length=1, max_length=50, pattern=r"^[a-z0-9_]+$"),
    Field(
        description=(
            "A provider listed by GET /api/v1/generations/providers, tried first; the others "
            "able to serve the request remain the ordered fallback. 'auto' or absent: the "
            "server's order."
        )
    ),
]


class _GenerationCreate(RequestModel):
    model_config = ConfigDict(extra="forbid")

    prompt: Prompt
    input_media_ids: InputMediaIds = Field(default_factory=list)
    style_reference_ids: list[uuid.UUID] = Field(
        default_factory=list,
        max_length=MAX_STYLE_REFERENCES,
        description=(
            "Images of the caller used as style references (only providers declaring the "
            "style_reference capability accept them; otherwise 503)."
        ),
    )
    project_id: uuid.UUID | None = Field(
        default=None, description="One of the caller's projects (not in the trash)."
    )
    provider: ProviderName | None = None

    @model_validator(mode="after")
    def _distinct_inputs(self) -> "_GenerationCreate":
        everything = [*self.input_media_ids, *self.style_reference_ids]
        if len(set(everything)) != len(everything):
            raise ValueError("input_media_ids et style_reference_ids doivent être différents.")
        if len(everything) > MAX_INPUT_MEDIA:
            raise ValueError(f"Au maximum {MAX_INPUT_MEDIA} images d'entrée et de style au total.")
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


class GenerationBatchCreate(RequestModel):
    model_config = ConfigDict(extra="forbid")

    request: GenerationCreate
    count: int = Field(
        ge=1,
        le=4,
        description=(
            "How many variations (1 to 4), each its own generation and job. Seeds: the "
            "request's seed + i, or a random seed per item chosen and recorded by the server."
        ),
    )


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
    batch_id: uuid.UUID | None = Field(
        default=None, description="Shared by the variations created together."
    )
    created_at: datetime
    updated_at: datetime


class GenerationBatch(ResponseModel):
    batch_id: uuid.UUID
    items: list["Generation"]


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


ProviderCapability = Literal["text_to_image", "image_to_image", "style_reference", "video", "text"]
ProviderStatus = Literal["not_configured", "misconfigured", "unreachable", "available"]


class GenerationProvider(ResponseModel):
    name: str
    label: str
    location: Literal["local", "remote"] = Field(
        description="local: a server on the owner's machine or network; remote: a third party."
    )
    capabilities: list[ProviderCapability]
    status: ProviderStatus = Field(
        description=(
            "not_configured (the default: its environment variables are not set), "
            "misconfigured, unreachable (configured but did not answer), available."
        )
    )
    message: str
    quality: int | None = Field(description="Quality declared by the owner (1-5), if configured.")
    cost: float | None = Field(
        description="Cost per request declared by the owner; 0 for local servers; null if unknown."
    )
    setup: list[str] = Field(description="Server environment variables that enable it.")
    note: str


class GenerationQuota(ResponseModel):
    limit: int | None = Field(description="Requests per 24 hours; null when unlimited.")
    used: int
    remaining: int | None


class GenerationProviders(ResponseModel):
    providers: list[GenerationProvider]
    selection: Literal["cost", "quality"] = Field(description="Order policy of the server.")
    order: list[str] = Field(description="Explicit order set by the owner, if any.")
    quota: GenerationQuota
