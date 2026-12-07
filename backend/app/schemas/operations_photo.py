"""Photo studio operation types and the photo edit state (contract version 1).

Each registered ``photo.*`` operation type has a pydantic model validating its
``parameters``. Photo operations carry *absolute* values: an operation sets the
fields it names and leaves the others as they were, so the edit state is the
last value written for each field along the effective history (undone edits
do not count). This keeps replay order-independent within a field and makes
retries harmless.

Types:

* ``photo.source``  ``{"media_id": uuid}``: the image the edits apply to (an image
  media of the project's owner, status ready).
* ``photo.adjust``  any non-empty subset of exposure (EV, -5..5) and contrast,
  highlights, shadows, whites, blacks, temperature, tint, vibrance, saturation
  (-100..100; 0 is neutral).
* ``photo.crop``    ``{"x", "y", "width", "height"}`` normalized to the source (0..1,
  the rectangle inside the image), optional ``aspect_ratio`` "W:H" or null (free).
  The full image (0, 0, 1, 1) removes the crop.
* ``photo.rotate``  ``quarter_turns`` (0..3, clockwise) and/or ``angle`` (fine
  straightening, degrees, -45..45).
* ``photo.flip``    ``horizontal`` and/or ``vertical`` (booleans).
"""

from __future__ import annotations

import uuid
from typing import Annotated

from pydantic import Field, StringConstraints, model_validator

from app.schemas.base import ResponseModel
from app.schemas.operations_parameters import NonEmptyParameters, OperationParameters

PHOTO_NAMESPACE = "photo."
PHOTO_STATE_SCHEMA_VERSION = 1

EXPOSURE_RANGE = (-5.0, 5.0)
SLIDER_RANGE = (-100.0, 100.0)
ANGLE_RANGE = (-45.0, 45.0)

Exposure = Annotated[float, Field(ge=EXPOSURE_RANGE[0], le=EXPOSURE_RANGE[1], allow_inf_nan=False)]
Slider = Annotated[float, Field(ge=SLIDER_RANGE[0], le=SLIDER_RANGE[1], allow_inf_nan=False)]
Unit = Annotated[float, Field(ge=0.0, le=1.0, allow_inf_nan=False)]
AspectRatio = Annotated[
    str,
    StringConstraints(pattern=r"^[1-9][0-9]{0,2}:[1-9][0-9]{0,2}$"),
    Field(description='"W:H" with integers 1..999, e.g. "4:3".'),
]

ADJUST_FIELDS = (
    "exposure",
    "contrast",
    "highlights",
    "shadows",
    "whites",
    "blacks",
    "temperature",
    "tint",
    "vibrance",
    "saturation",
)


_Parameters = OperationParameters
_NonEmpty = NonEmptyParameters


class PhotoSourceParameters(_Parameters):
    """Set the image the edits apply to: a ready image media of the project's owner."""

    media_id: uuid.UUID


class PhotoAdjustParameters(_NonEmpty):
    """Set tone and color sliders: exposure in EV (-5..5), the others -100..100
    (0 is neutral). Only the fields sent change."""

    exposure: Exposure = None  # type: ignore[assignment]
    contrast: Slider = None  # type: ignore[assignment]
    highlights: Slider = None  # type: ignore[assignment]
    shadows: Slider = None  # type: ignore[assignment]
    whites: Slider = None  # type: ignore[assignment]
    blacks: Slider = None  # type: ignore[assignment]
    temperature: Slider = None  # type: ignore[assignment]
    tint: Slider = None  # type: ignore[assignment]
    vibrance: Slider = None  # type: ignore[assignment]
    saturation: Slider = None  # type: ignore[assignment]


class PhotoCropParameters(_Parameters):
    """Set the crop rectangle, normalized to the source (0..1) and inside it
    (x + width <= 1, y + height <= 1); aspect_ratio "W:H" or null (free).
    (0, 0, 1, 1) removes the crop. Replaces the whole crop."""

    x: Unit
    y: Unit
    width: Annotated[float, Field(gt=0.0, le=1.0, allow_inf_nan=False)]
    height: Annotated[float, Field(gt=0.0, le=1.0, allow_inf_nan=False)]
    aspect_ratio: AspectRatio | None = None

    @model_validator(mode="after")
    def _inside(self):
        # A small tolerance for float rounding on the client.
        if self.x + self.width > 1.0 + 1e-9 or self.y + self.height > 1.0 + 1e-9:
            raise ValueError("the crop rectangle must lie inside the image (x + width <= 1)")
        return self


class PhotoRotateParameters(_NonEmpty):
    """Set the rotation: quarter_turns clockwise (0..3) and/or a fine
    straightening angle in degrees (-45..45)."""

    quarter_turns: Annotated[int, Field(ge=0, le=3)] = None  # type: ignore[assignment]
    angle: Annotated[float, Field(ge=ANGLE_RANGE[0], le=ANGLE_RANGE[1], allow_inf_nan=False)] = None  # type: ignore[assignment]


class PhotoFlipParameters(_NonEmpty):
    """Set horizontal and/or vertical mirroring."""

    horizontal: bool = None  # type: ignore[assignment]
    vertical: bool = None  # type: ignore[assignment]


# The registry: type -> parameters model. Unknown photo.* types are refused.
PHOTO_OPERATION_TYPES: dict[str, type[_Parameters]] = {
    "photo.source": PhotoSourceParameters,
    "photo.adjust": PhotoAdjustParameters,
    "photo.crop": PhotoCropParameters,
    "photo.rotate": PhotoRotateParameters,
    "photo.flip": PhotoFlipParameters,
}

# Accepted with free-form parameters for compatibility with clients and tests
# written before the registry; ignored by the photo state. To be removed once
# no client sends them (see changes/backend-projects-photo.md).
LEGACY_PHOTO_TYPES = frozenset({"photo.adjust_exposure"})


# --- Photo edit state (GET /api/v1/projects/{id}/photo-state) ----------------


class PhotoAdjustState(ResponseModel):
    exposure: float = 0.0
    contrast: float = 0.0
    highlights: float = 0.0
    shadows: float = 0.0
    whites: float = 0.0
    blacks: float = 0.0
    temperature: float = 0.0
    tint: float = 0.0
    vibrance: float = 0.0
    saturation: float = 0.0


class PhotoCropState(ResponseModel):
    x: float = 0.0
    y: float = 0.0
    width: float = 1.0
    height: float = 1.0
    aspect_ratio: str | None = None


class PhotoRotationState(ResponseModel):
    quarter_turns: int = Field(default=0, description="Clockwise quarter turns, 0..3.")
    angle: float = Field(default=0.0, description="Fine straightening in degrees, -45..45.")


class PhotoFlipState(ResponseModel):
    horizontal: bool = False
    vertical: bool = False


class PhotoState(ResponseModel):
    schema_version: int = Field(
        default=PHOTO_STATE_SCHEMA_VERSION,
        description="Version of this contract; incremented on incompatible changes.",
    )
    project_id: uuid.UUID
    head_sequence: int = Field(description="The state is computed from the log up to here.")
    source_media_id: uuid.UUID | None = Field(
        description="Media of the effective photo.source, or null. It may have been deleted "
        "from the library since."
    )
    adjust: PhotoAdjustState
    crop: PhotoCropState
    rotation: PhotoRotationState
    flip: PhotoFlipState
    applied_sequences: list[int] = Field(
        description="Sequences of the effective photo operations, in order."
    )
    ignored_sequences: list[int] = Field(
        description="Effective operations that are not registered photo operations (other "
        "namespaces, legacy types or invalid stored parameters), in order."
    )
