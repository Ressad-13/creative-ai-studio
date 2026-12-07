"""Registry of operation types with validated parameters (photo studio foundation).

``validate_parameters`` is called before an operation is appended:

* registered ``photo.*`` types: parameters validated by their pydantic model
  (app/schemas/operations_photo.py) and stored normalized; ``photo.source``
  also checks the referenced media (read-only lookup of app.models.media);
* other ``photo.*`` types: 422 unknown_operation_type (except the legacy ones);
* other namespaces: unchanged (any JSON object), for the studios still to come.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

from pydantic import BaseModel, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models.media import Media
from app.models.projects import Project
from app.schemas.operations_photo import (
    LEGACY_PHOTO_TYPES,
    PHOTO_NAMESPACE,
    PHOTO_OPERATION_TYPES,
    PhotoSourceParameters,
)

MEDIA_READY = "ready"
IMAGE_CONTENT_TYPE_PREFIX = "image/"


def parse_photo_parameters(type: str, parameters: dict[str, Any]) -> BaseModel:
    """The validated parameters of a registered photo type (ValidationError otherwise).

    Strict JSON validation: numbers must be JSON numbers, booleans JSON booleans.
    """
    model = PHOTO_OPERATION_TYPES[type]
    return model.model_validate_json(json.dumps(parameters), strict=True)


def _invalid_parameters(type: str, error: ValidationError) -> ApiError:
    details = [
        {
            "location": ["body", "parameters", *err.get("loc", ())],
            "message": err.get("msg", ""),
        }
        for err in error.errors()
    ]
    return ApiError(
        422,
        "invalid_operation_parameters",
        f"The parameters are invalid for the operation type {type}.",
        details=details,
    )


def _media_error(code: str, message: str) -> ApiError:
    return ApiError(
        422,
        code,
        message,
        details=[{"location": ["body", "parameters", "media_id"], "message": message}],
    )


def check_source_media(db: Session, project: Project, media_id: uuid.UUID) -> Media:
    """The media must exist, belong to the project's owner, be an image and be ready.

    Another user's media is reported exactly like a missing one.
    """
    media = db.scalar(select(Media).where(Media.id == media_id, Media.owner_id == project.owner_id))
    if media is None:
        raise _media_error("media_not_found", "The media does not exist.")
    if not media.content_type.lower().startswith(IMAGE_CONTENT_TYPE_PREFIX):
        raise _media_error("media_not_an_image", "The media is not an image.")
    if media.status != MEDIA_READY:
        raise _media_error("media_not_ready", "The media is not ready (upload or processing).")
    return media


def validate_parameters(
    db: Session, project: Project, type: str, parameters: dict[str, Any]
) -> dict[str, Any]:
    """The parameters to store for ``type``, or ApiError 422."""
    if not type.startswith(PHOTO_NAMESPACE) or type in LEGACY_PHOTO_TYPES:
        return parameters
    if type not in PHOTO_OPERATION_TYPES:
        raise ApiError(
            422,
            "unknown_operation_type",
            f"Unknown photo operation type {type}.",
            known_types=sorted(PHOTO_OPERATION_TYPES),
        )
    try:
        model = parse_photo_parameters(type, parameters)
    except ValidationError as error:
        raise _invalid_parameters(type, error) from None
    if isinstance(model, PhotoSourceParameters):
        check_source_media(db, project, model.media_id)
    return model.model_dump(mode="json", exclude_unset=True)
