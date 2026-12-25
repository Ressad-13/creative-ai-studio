"""Non-destructive photo edit state of a project (photo studio foundation).

The state is computed by replaying the log with the same resolution as undo,
redo and version restore (operations.analyze_history): only the effective
edits count, in order, and each registered photo operation sets the fields it
carries (absolute values, app/schemas/operations_photo.py).
"""

from __future__ import annotations

import uuid
from typing import Any

from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models.projects import Project
from app.schemas.operations_photo import (
    LAYER_TYPES,
    MAX_LAYERS,
    MAX_STROKES,
    PHOTO_OPERATION_TYPES,
    PhotoAdjustState,
    PhotoCropState,
    PhotoCurvesState,
    PhotoDetailState,
    PhotoFlipState,
    PhotoGradeState,
    PhotoGradeWheelState,
    PhotoHslRangeState,
    PhotoHslState,
    PhotoLayerAddParameters,
    PhotoLayerMaskParameters,
    PhotoLayerMoveParameters,
    PhotoLayerRemoveParameters,
    PhotoLayerState,
    PhotoLayerUpdateParameters,
    PhotoLevelsState,
    PhotoLutState,
    PhotoMaskStrokeParameters,
    PhotoRotationState,
    PhotoState,
    PhotoVignetteState,
)
from app.services.operations import analyze_history, load_log
from app.services.operations_types import parameter_error, parse_photo_parameters

PHOTO_KIND = "photo"

# Operation type -> the part of the state it updates.
_TARGETS = {
    "photo.adjust": "adjust",
    "photo.crop": "crop",
    "photo.rotate": "rotation",
    "photo.flip": "flip",
    "photo.curves": "curves",
    "photo.levels": "levels",
    "photo.hsl": "hsl",
    "photo.detail": "detail",
    "photo.vignette": "vignette",
    "photo.grade": "grade",
    "photo.lut": "lut",
}


def not_a_photo_project() -> ApiError:
    return ApiError(409, "not_a_photo_project", "L'état photo n'existe que pour les projets photo.")


def _neutral_layer(layer_id: uuid.UUID, name: str) -> dict[str, Any]:
    return {
        "id": layer_id,
        "name": name,
        "visible": True,
        "opacity": 1.0,
        "adjust": {},
        "mask": {"kind": "full", "invert": False, "linear": None, "radial": None, "strokes": []},
    }


def layer_problem(layers: list[dict[str, Any]], model: Any) -> ApiError | None:
    """Why a layer operation does not apply to ``layers`` (None when it does)."""
    if isinstance(model, PhotoLayerAddParameters):
        if any(layer["id"] == model.layer_id for layer in layers):
            return parameter_error(
                "layer_exists", ("Un calque avec cet identifiant existe déjà."), "layer_id"
            )
        if len(layers) >= MAX_LAYERS:
            return parameter_error(
                "too_many_layers", f"Une photo a au maximum {MAX_LAYERS} calques.", "layer_id"
            )
        return None
    layer = next((item for item in layers if item["id"] == model.layer_id), None)
    if layer is None:
        return parameter_error("layer_not_found", "Le calque n'existe pas.", "layer_id")
    if isinstance(model, PhotoMaskStrokeParameters):
        if layer["mask"]["kind"] != "brush":
            return parameter_error(
                "mask_not_brush",
                ("Les tracés demandent un calque dont le masque est un pinceau."),
                "layer_id",
            )
        if len(layer["mask"]["strokes"]) >= MAX_STROKES:
            return parameter_error(
                "too_many_strokes", f"Un masque a au maximum {MAX_STROKES} tracés.", "points"
            )
    return None


def apply_layer_operation(layers: list[dict[str, Any]], model: Any) -> None:
    """Applies a layer operation that layer_problem accepted (in place)."""
    if isinstance(model, PhotoLayerAddParameters):
        layers.append(_neutral_layer(model.layer_id, model.name))
        return
    index = next(i for i, item in enumerate(layers) if item["id"] == model.layer_id)
    layer = layers[index]
    if isinstance(model, PhotoLayerUpdateParameters):
        values = model.model_dump(exclude_unset=True, exclude={"layer_id"})
        layer["adjust"] = {**layer["adjust"], **values.pop("adjust", {})}
        layer.update(values)
    elif isinstance(model, PhotoLayerRemoveParameters):
        layers.pop(index)
    elif isinstance(model, PhotoLayerMoveParameters):
        layers.insert(min(model.index, len(layers) - 1), layers.pop(index))
    elif isinstance(model, PhotoLayerMaskParameters):
        mask = model.model_dump(exclude={"layer_id"})
        layer["mask"] = {**mask, "strokes": []}
    elif isinstance(model, PhotoMaskStrokeParameters):
        stroke = model.model_dump(exclude={"layer_id"})
        stroke["points"] = [list(point) for point in stroke["points"]]
        layer["mask"]["strokes"].append(stroke)


def replay_photo_state(log: list[Any]) -> dict[str, Any]:
    """The photo edit state of a complete log (rows with sequence, type, parameters)."""
    by_sequence = {row.sequence: row for row in log}
    parts: dict[str, dict[str, Any]] = {name: {} for name in _TARGETS.values()}
    source: uuid.UUID | None = None
    applied: list[int] = []
    ignored: list[int] = []
    layers: list[dict[str, Any]] = []
    for sequence in analyze_history(log).effective():
        row = by_sequence[sequence]
        if row.type not in PHOTO_OPERATION_TYPES or not isinstance(row.parameters, dict):
            ignored.append(sequence)
            continue
        try:
            parameters = parse_photo_parameters(row.type, row.parameters)
        except ValidationError:
            ignored.append(sequence)  # stored before validation existed
            continue
        if row.type in LAYER_TYPES:
            if layer_problem(layers, parameters) is not None:
                ignored.append(sequence)  # e.g. its layer was undone since
                continue
            apply_layer_operation(layers, parameters)
        elif row.type == "photo.source":
            source = parameters.media_id  # type: ignore[attr-defined]
        else:
            values = parameters.model_dump(exclude_unset=True)
            part = parts[_TARGETS[row.type]]
            if row.type == "photo.crop":
                values.setdefault("aspect_ratio", None)  # a new crop replaces the whole crop
            if row.type == "photo.levels":
                part.clear()  # new levels replace the whole setting (outputs default)
                values = parameters.model_dump()
            if row.type == "photo.curves":
                values = {name: [list(point) for point in curve] for name, curve in values.items()}
            if row.type == "photo.lut" and "lut" in values:
                table = values.pop("lut") or {"name": None, "size": 0, "data": None}
                part.update(table)
            if row.type in ("photo.hsl", "photo.grade"):
                for name, fields in list(values.items()):
                    if not isinstance(fields, dict):
                        continue
                    values.pop(name)
                    part.setdefault(name, {}).update(fields)  # per range/wheel, per field
            part.update(values)
        applied.append(sequence)
    return {
        "source_media_id": source,
        "adjust": PhotoAdjustState(**parts["adjust"]),
        "crop": PhotoCropState(**parts["crop"]),
        "rotation": PhotoRotationState(**parts["rotation"]),
        "flip": PhotoFlipState(**parts["flip"]),
        "curves": PhotoCurvesState(**parts["curves"]),
        "levels": PhotoLevelsState(**parts["levels"]),
        "hsl": PhotoHslState(
            **{name: PhotoHslRangeState(**fields) for name, fields in parts["hsl"].items()}
        ),
        "detail": PhotoDetailState(**parts["detail"]),
        "vignette": PhotoVignetteState(**parts["vignette"]),
        "grade": PhotoGradeState(
            **{
                name: PhotoGradeWheelState(**fields) if isinstance(fields, dict) else fields
                for name, fields in parts["grade"].items()
            }
        ),
        "lut": PhotoLutState(**parts["lut"]),
        "layers": [PhotoLayerState(**layer) for layer in layers],
        "applied_sequences": applied,
        "ignored_sequences": ignored,
    }


def check_photo_layer_operation(db: Session, project: Project, model: Any) -> None:
    """ApiError 422 unless the layer operation applies to the layers at the head."""
    layers = replay_photo_state(load_log(db, project, project.head_sequence))["layers"]
    current = [layer.model_dump() for layer in layers]
    problem = layer_problem(current, model)
    if problem is not None:
        raise problem


def photo_state(db: Session, project: Project) -> PhotoState:
    """The state at the project's head; 409 not_a_photo_project for other kinds."""
    if project.kind != PHOTO_KIND:
        raise not_a_photo_project()
    head = project.head_sequence
    log = load_log(db, project, head)
    return PhotoState(project_id=project.id, head_sequence=head, **replay_photo_state(log))
