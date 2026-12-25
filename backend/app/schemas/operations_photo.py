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
* ``photo.curves``  any non-empty subset of ``rgb``, ``red``, ``green``, ``blue``: a
  point curve each, 2..16 points ``[x, y]`` (integers 0..255, x strictly
  increasing). A channel curve replaces that channel's whole curve. The identity
  is ``[[0, 0], [255, 255]]``. Rendered as a monotone cubic through the points;
  the channel curve is applied first, then the RGB curve.
* ``photo.levels``  input ``black`` (0..254), ``white`` (1..255, > black) and
  ``gamma`` (0.1..9.99), optional ``output_black``/``output_white`` (0..255,
  default 0 and 255). Replaces the whole levels setting.
* ``photo.hsl``     a non-empty subset of the eight hue ranges (red, orange,
  yellow, green, aqua, blue, purple, magenta), each a non-empty subset of
  ``hue``, ``saturation``, ``luminance`` (-100..100).
* ``photo.detail``  ``sharpness`` (0..100) and/or ``clarity`` (-100..100).
* ``photo.vignette`` a non-empty subset of ``amount`` (-100..100, negative
  darkens the corners), ``midpoint`` (0..100), ``feather`` (0..100),
  ``roundness`` (0..100).
* ``photo.grade``   colour wheels: a non-empty subset of ``shadows``,
  ``midtones``, ``highlights`` (each a non-empty subset of ``hue`` 0..360,
  ``amount`` 0..100, ``luminance`` -100..100) and ``balance`` (-100..100, moves
  the split between shadows and highlights).
* ``photo.lut``     a 3D colour lookup table: ``lut`` ``{"name", "size" 2..17,
  "data"}`` (``data`` is base64 of size**3 RGB byte triples, red fastest, as in
  a .cube file) or null to remove it, and/or ``intensity`` (0..100).

Adjustment layers (applied in order on top of the global edits, before the
vignette), each with its own tone/colour sliders, opacity and mask. Mask
coordinates are normalized to the ORIGINAL image (0..1, gradients may extend
to -1..2), so masks stay on the subject when the photo is cropped or turned:

* ``photo.layer_add``    ``layer_id`` (uuid, new), ``name``: a neutral layer on top
  with a full mask (at most 8 layers).
* ``photo.layer_update`` ``layer_id`` and a non-empty subset of ``name``,
  ``visible``, ``opacity`` (0..1) and ``adjust`` (a non-empty subset of the
  photo.adjust sliders).
* ``photo.layer_remove`` ``layer_id``.
* ``photo.layer_move``   ``layer_id``, ``index`` (0 = bottom).
* ``photo.layer_mask``   ``layer_id``, ``kind`` full | brush | linear | radial,
  ``invert``, and ``linear`` {x1, y1, x2, y2} (full effect at 1, none at 2) or
  ``radial`` {cx, cy, rx, ry, feather}. Replaces the whole mask (brush strokes
  included).
* ``photo.mask_stroke``  ``layer_id``, ``mode`` paint | erase, ``size`` (brush
  diameter as a fraction of the original's long edge, 0.001..0.5),
  ``hardness`` (0..1), ``flow`` (0.05..1), ``points`` [[x, y], ...] (1..2000,
  0..1): adds one stroke to a brush mask (at most 500 strokes per layer).
"""

from __future__ import annotations

import base64
import binascii
import uuid
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, field_validator, model_validator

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


CurvePoint = tuple[Annotated[int, Field(ge=0, le=255)], Annotated[int, Field(ge=0, le=255)]]
CurvePoints = Annotated[
    list[CurvePoint],
    Field(
        min_length=2,
        max_length=16,
        description="2..16 points [x, y], integers 0..255, x strictly increasing.",
    ),
]
IDENTITY_CURVE: tuple[tuple[int, int], ...] = ((0, 0), (255, 255))
CURVE_CHANNELS = ("rgb", "red", "green", "blue")
HSL_RANGES = ("red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta")
Percent = Annotated[float, Field(ge=0.0, le=100.0, allow_inf_nan=False)]
Level = Annotated[int, Field(ge=0, le=255)]


def _check_curve(points: list[tuple[int, int]] | None) -> list[tuple[int, int]] | None:
    if points is None:
        return points
    xs = [x for x, _ in points]
    if any(b <= a for a, b in zip(xs, xs[1:], strict=False)):
        raise ValueError("les points de la courbe doivent avoir des x strictement croissants")
    return points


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
            raise ValueError("le rectangle de recadrage doit rester dans l'image (x + width <= 1)")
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


class PhotoCurvesParameters(_NonEmpty):
    """Set point curves: any non-empty subset of rgb, red, green, blue, each 2..16
    points [x, y] (integers 0..255, x strictly increasing). A curve replaces that
    channel's whole curve; [[0, 0], [255, 255]] is the identity. Channel curves
    are applied first, then the RGB curve."""

    rgb: CurvePoints = None  # type: ignore[assignment]
    red: CurvePoints = None  # type: ignore[assignment]
    green: CurvePoints = None  # type: ignore[assignment]
    blue: CurvePoints = None  # type: ignore[assignment]

    _increasing = field_validator(*CURVE_CHANNELS)(_check_curve)


class PhotoLevelsParameters(_Parameters):
    """Set levels: input black (0..254) and white (1..255, greater than black),
    gamma (0.1..9.99, 1 is neutral), optional output_black and output_white
    (0..255, defaults 0 and 255). Replaces the whole levels setting."""

    black: Annotated[int, Field(ge=0, le=254)]
    white: Annotated[int, Field(ge=1, le=255)]
    gamma: Annotated[float, Field(ge=0.1, le=9.99, allow_inf_nan=False)]
    output_black: Level = 0
    output_white: Level = 255

    @model_validator(mode="after")
    def _ordered(self):
        if self.white <= self.black:
            raise ValueError("le blanc doit être supérieur au noir")
        return self


class HslRange(NonEmptyParameters):
    """Hue shift, saturation and luminance of one hue range (-100..100)."""

    hue: Slider = None  # type: ignore[assignment]
    saturation: Slider = None  # type: ignore[assignment]
    luminance: Slider = None  # type: ignore[assignment]


class PhotoHslParameters(_NonEmpty):
    """Set hue, saturation and luminance per hue range: a non-empty subset of red,
    orange, yellow, green, aqua, blue, purple, magenta, each a non-empty subset of
    hue, saturation, luminance (-100..100, 0 is neutral). Only the fields sent
    change."""

    red: HslRange = None  # type: ignore[assignment]
    orange: HslRange = None  # type: ignore[assignment]
    yellow: HslRange = None  # type: ignore[assignment]
    green: HslRange = None  # type: ignore[assignment]
    aqua: HslRange = None  # type: ignore[assignment]
    blue: HslRange = None  # type: ignore[assignment]
    purple: HslRange = None  # type: ignore[assignment]
    magenta: HslRange = None  # type: ignore[assignment]


class PhotoDetailParameters(_NonEmpty):
    """Set sharpness (0..100, unsharp mask) and/or clarity (-100..100, midtone
    local contrast). Only the fields sent change."""

    sharpness: Percent = None  # type: ignore[assignment]
    clarity: Slider = None  # type: ignore[assignment]


class PhotoVignetteParameters(_NonEmpty):
    """Set the post-crop vignette: amount (-100..100, negative darkens the
    corners, positive lightens them), midpoint, feather and roundness (0..100).
    Only the fields sent change."""

    amount: Slider = None  # type: ignore[assignment]
    midpoint: Percent = None  # type: ignore[assignment]
    feather: Percent = None  # type: ignore[assignment]
    roundness: Percent = None  # type: ignore[assignment]


class GradeWheel(NonEmptyParameters):
    """One colour wheel: hue (degrees 0..360), amount (0..100) and luminance
    (-100..100). Only the fields sent change."""

    hue: Annotated[float, Field(ge=0.0, le=360.0, allow_inf_nan=False)] = None  # type: ignore[assignment]
    amount: Percent = None  # type: ignore[assignment]
    luminance: Slider = None  # type: ignore[assignment]


class PhotoGradeParameters(_NonEmpty):
    """Set the colour wheels of shadows, midtones and highlights and/or the
    balance between them (-100..100). Only the fields sent change."""

    shadows: GradeWheel = None  # type: ignore[assignment]
    midtones: GradeWheel = None  # type: ignore[assignment]
    highlights: GradeWheel = None  # type: ignore[assignment]
    balance: Slider = None  # type: ignore[assignment]


LUT_MAX_SIZE = 17


class LutTable(OperationParameters):
    """A 3D lookup table: size points per axis (2..17), data = base64 of
    size**3 RGB byte triples, red index fastest, then green, then blue."""

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    size: Annotated[int, Field(ge=2, le=LUT_MAX_SIZE)]
    data: Annotated[str, StringConstraints(max_length=4 * ((LUT_MAX_SIZE**3 * 3 + 2) // 3))]

    @model_validator(mode="after")
    def _data_length(self):
        try:
            raw = base64.b64decode(self.data, validate=True)
        except (binascii.Error, ValueError) as error:
            raise ValueError("data doit être en base64") from error
        if len(raw) != self.size**3 * 3:
            raise ValueError("data doit contenir size**3 triplets RVB")
        return self


class PhotoLutParameters(_NonEmpty):
    """Set the lookup table (null removes it) and/or its intensity (0..100)."""

    lut: LutTable | None = None
    intensity: Percent = None  # type: ignore[assignment]


MAX_LAYERS = 8
MAX_STROKES = 500
MAX_STROKE_POINTS = 2000
Opacity = Annotated[float, Field(ge=0.0, le=1.0, allow_inf_nan=False)]
Extended = Annotated[float, Field(ge=-1.0, le=2.0, allow_inf_nan=False)]
LayerName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
MaskKind = Literal["full", "brush", "linear", "radial"]
StrokePoint = tuple[Unit, Unit]


class LayerAdjust(NonEmptyParameters):
    """A non-empty subset of the photo.adjust sliders, for one layer."""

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


class LinearMask(OperationParameters):
    """Linear gradient: full effect on the (x1, y1) side, none beyond (x2, y2)."""

    x1: Extended
    y1: Extended
    x2: Extended
    y2: Extended

    @model_validator(mode="after")
    def _distinct(self):
        if abs(self.x1 - self.x2) < 1e-6 and abs(self.y1 - self.y2) < 1e-6:
            raise ValueError("le début et la fin du dégradé doivent être différents")
        return self


class RadialMask(OperationParameters):
    """Radial gradient: an ellipse centred on (cx, cy) with radii rx (fraction of the
    width) and ry (fraction of the height); feather 0..100 softens its edge."""

    cx: Extended
    cy: Extended
    rx: Annotated[float, Field(gt=0.0, le=2.0, allow_inf_nan=False)]
    ry: Annotated[float, Field(gt=0.0, le=2.0, allow_inf_nan=False)]
    feather: Percent = 50.0


class PhotoLayerAddParameters(_Parameters):
    """Add a neutral adjustment layer on top, with a full mask (at most 8 layers);
    layer_id is chosen by the client and must be new."""

    layer_id: uuid.UUID
    name: LayerName


class PhotoLayerUpdateParameters(_Parameters):
    """Change a layer: a non-empty subset of name, visible, opacity (0..1) and
    adjust (a non-empty subset of the photo.adjust sliders). Only the fields sent
    change."""

    layer_id: uuid.UUID
    name: LayerName = None  # type: ignore[assignment]
    visible: bool = None  # type: ignore[assignment]
    opacity: Opacity = None  # type: ignore[assignment]
    adjust: LayerAdjust = None  # type: ignore[assignment]

    @model_validator(mode="after")
    def _something(self):
        if not self.model_fields_set - {"layer_id"}:
            raise ValueError(
                "au moins un champ parmi name, visible, opacity, adjust est obligatoire"
            )
        return self


class PhotoLayerRemoveParameters(_Parameters):
    """Remove a layer."""

    layer_id: uuid.UUID


class PhotoLayerMoveParameters(_Parameters):
    """Move a layer to index (0 = bottom, applied first); an index past the top
    moves it to the top."""

    layer_id: uuid.UUID
    index: Annotated[int, Field(ge=0, le=MAX_LAYERS - 1)]


class PhotoLayerMaskParameters(_Parameters):
    """Set a layer's mask: kind full | brush | linear | radial, invert, and the
    linear or radial gradient its kind needs (coordinates normalized to the
    original). Replaces the whole mask; brush strokes are cleared."""

    layer_id: uuid.UUID
    kind: MaskKind
    invert: bool = False
    linear: LinearMask | None = None
    radial: RadialMask | None = None

    @model_validator(mode="after")
    def _matching(self):
        if (self.kind == "linear") != (self.linear is not None):
            raise ValueError("linear est obligatoire pour le type linear, et seulement pour lui")
        if (self.kind == "radial") != (self.radial is not None):
            raise ValueError("radial est obligatoire pour le type radial, et seulement pour lui")
        return self


class PhotoMaskStrokeParameters(_Parameters):
    """Add one brush stroke to a layer whose mask kind is brush: mode paint or
    erase, size (diameter as a fraction of the original's long edge, 0.001..0.5),
    hardness (0..1), flow (0.05..1), points [[x, y], ...] (1..2000, normalized to
    the original). At most 500 strokes per layer."""

    layer_id: uuid.UUID
    mode: Literal["paint", "erase"]
    size: Annotated[float, Field(ge=0.001, le=0.5, allow_inf_nan=False)]
    hardness: Unit = 0.5
    flow: Annotated[float, Field(ge=0.05, le=1.0, allow_inf_nan=False)] = 1.0
    points: Annotated[list[StrokePoint], Field(min_length=1, max_length=MAX_STROKE_POINTS)]


# Layer operations: checked against the layers at the head.
LAYER_TYPES = frozenset(
    {
        "photo.layer_add",
        "photo.layer_update",
        "photo.layer_remove",
        "photo.layer_move",
        "photo.layer_mask",
        "photo.mask_stroke",
    }
)


# The registry: type -> parameters model. Unknown photo.* types are refused.
PHOTO_OPERATION_TYPES: dict[str, type[_Parameters]] = {
    "photo.source": PhotoSourceParameters,
    "photo.adjust": PhotoAdjustParameters,
    "photo.crop": PhotoCropParameters,
    "photo.rotate": PhotoRotateParameters,
    "photo.flip": PhotoFlipParameters,
    "photo.curves": PhotoCurvesParameters,
    "photo.levels": PhotoLevelsParameters,
    "photo.hsl": PhotoHslParameters,
    "photo.detail": PhotoDetailParameters,
    "photo.vignette": PhotoVignetteParameters,
    "photo.grade": PhotoGradeParameters,
    "photo.lut": PhotoLutParameters,
    "photo.layer_add": PhotoLayerAddParameters,
    "photo.layer_update": PhotoLayerUpdateParameters,
    "photo.layer_remove": PhotoLayerRemoveParameters,
    "photo.layer_move": PhotoLayerMoveParameters,
    "photo.layer_mask": PhotoLayerMaskParameters,
    "photo.mask_stroke": PhotoMaskStrokeParameters,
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


def _identity() -> list[list[int]]:
    return [list(point) for point in IDENTITY_CURVE]


class PhotoCurvesState(ResponseModel):
    rgb: list[list[int]] = Field(default_factory=_identity)
    red: list[list[int]] = Field(default_factory=_identity)
    green: list[list[int]] = Field(default_factory=_identity)
    blue: list[list[int]] = Field(default_factory=_identity)


class PhotoLevelsState(ResponseModel):
    black: int = 0
    white: int = 255
    gamma: float = 1.0
    output_black: int = 0
    output_white: int = 255


class PhotoHslRangeState(ResponseModel):
    hue: float = 0.0
    saturation: float = 0.0
    luminance: float = 0.0


class PhotoHslState(ResponseModel):
    red: PhotoHslRangeState = Field(default_factory=PhotoHslRangeState)
    orange: PhotoHslRangeState = Field(default_factory=PhotoHslRangeState)
    yellow: PhotoHslRangeState = Field(default_factory=PhotoHslRangeState)
    green: PhotoHslRangeState = Field(default_factory=PhotoHslRangeState)
    aqua: PhotoHslRangeState = Field(default_factory=PhotoHslRangeState)
    blue: PhotoHslRangeState = Field(default_factory=PhotoHslRangeState)
    purple: PhotoHslRangeState = Field(default_factory=PhotoHslRangeState)
    magenta: PhotoHslRangeState = Field(default_factory=PhotoHslRangeState)


class PhotoDetailState(ResponseModel):
    sharpness: float = 0.0
    clarity: float = 0.0


class PhotoVignetteState(ResponseModel):
    amount: float = 0.0
    midpoint: float = 50.0
    feather: float = 50.0
    roundness: float = 0.0


class PhotoGradeWheelState(ResponseModel):
    hue: float = 0.0
    amount: float = 0.0
    luminance: float = 0.0


class PhotoGradeState(ResponseModel):
    shadows: PhotoGradeWheelState = Field(default_factory=PhotoGradeWheelState)
    midtones: PhotoGradeWheelState = Field(default_factory=PhotoGradeWheelState)
    highlights: PhotoGradeWheelState = Field(default_factory=PhotoGradeWheelState)
    balance: float = 0.0


class PhotoLutState(ResponseModel):
    name: str | None = None
    size: int = 0
    data: str | None = Field(
        default=None, description="Base64 RGB triples, red fastest; null: no LUT."
    )
    intensity: float = 100.0


class PhotoLinearMaskState(ResponseModel):
    x1: float
    y1: float
    x2: float
    y2: float


class PhotoRadialMaskState(ResponseModel):
    cx: float
    cy: float
    rx: float
    ry: float
    feather: float


class PhotoMaskStrokeState(ResponseModel):
    mode: Literal["paint", "erase"]
    size: float
    hardness: float
    flow: float
    points: list[list[float]]


class PhotoLayerMaskState(ResponseModel):
    kind: MaskKind = "full"
    invert: bool = False
    linear: PhotoLinearMaskState | None = None
    radial: PhotoRadialMaskState | None = None
    strokes: list[PhotoMaskStrokeState] = Field(default_factory=list)


class PhotoLayerState(ResponseModel):
    id: uuid.UUID
    name: str
    visible: bool = True
    opacity: float = 1.0
    adjust: PhotoAdjustState = Field(default_factory=PhotoAdjustState)
    mask: PhotoLayerMaskState = Field(default_factory=PhotoLayerMaskState)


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
    curves: PhotoCurvesState
    levels: PhotoLevelsState
    hsl: PhotoHslState
    detail: PhotoDetailState
    vignette: PhotoVignetteState
    grade: PhotoGradeState = Field(default_factory=PhotoGradeState)
    lut: PhotoLutState = Field(default_factory=PhotoLutState)
    layers: list[PhotoLayerState] = Field(
        description="Adjustment layers, bottom first (applied in this order)."
    )
    applied_sequences: list[int] = Field(
        description="Sequences of the effective photo operations, in order."
    )
    ignored_sequences: list[int] = Field(
        description="Effective operations that are not registered photo operations (other "
        "namespaces, legacy types or invalid stored parameters), in order."
    )
