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
    PHOTO_OPERATION_TYPES,
    PhotoAdjustState,
    PhotoCropState,
    PhotoCurvesState,
    PhotoDetailState,
    PhotoFlipState,
    PhotoHslRangeState,
    PhotoHslState,
    PhotoLevelsState,
    PhotoRotationState,
    PhotoState,
    PhotoVignetteState,
)
from app.services.operations import analyze_history, load_log
from app.services.operations_types import parse_photo_parameters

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
}


def not_a_photo_project() -> ApiError:
    return ApiError(
        409, "not_a_photo_project", "The photo state exists only for projects of kind photo."
    )


def replay_photo_state(log: list[Any]) -> dict[str, Any]:
    """The photo edit state of a complete log (rows with sequence, type, parameters)."""
    by_sequence = {row.sequence: row for row in log}
    parts: dict[str, dict[str, Any]] = {name: {} for name in _TARGETS.values()}
    source: uuid.UUID | None = None
    applied: list[int] = []
    ignored: list[int] = []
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
        if row.type == "photo.source":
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
            if row.type == "photo.hsl":
                for name, fields in values.items():
                    part.setdefault(name, {}).update(fields)  # per range, per field
                values = {}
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
        "applied_sequences": applied,
        "ignored_sequences": ignored,
    }


def photo_state(db: Session, project: Project) -> PhotoState:
    """The state at the project's head; 409 not_a_photo_project for other kinds."""
    if project.kind != PHOTO_KIND:
        raise not_a_photo_project()
    head = project.head_sequence
    log = load_log(db, project, head)
    return PhotoState(project_id=project.id, head_sequence=head, **replay_photo_state(log))
