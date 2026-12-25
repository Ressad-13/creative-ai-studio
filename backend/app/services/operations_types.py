"""Registry of operation types with validated parameters (photo, video, audio studios).

``validate_parameters`` is called before an operation is appended:

* registered ``photo.*``, ``video.*`` and ``audio.*`` types: parameters validated
  by their pydantic model (app/schemas/operations_photo.py, operations_video.py,
  operations_audio.py) and stored normalized, then checked against the project
  where needed (referenced media: read-only lookup of app.models.media; video
  clips and audio regions: the state at the head, services/projects_video.py
  and projects_audio.py);
* other types of these namespaces: 422 unknown_operation_type (except the legacy
  ones);
* other namespaces: unchanged (any JSON object), for the studios still to come.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models.media import Media
from app.models.projects import Project
from app.schemas.operations_audio import AUDIO_NAMESPACE, AUDIO_OPERATION_TYPES
from app.schemas.operations_parameters import OperationParameters
from app.schemas.operations_photo import (
    LAYER_TYPES as PHOTO_LAYER_TYPES,
)
from app.schemas.operations_photo import (
    LEGACY_PHOTO_TYPES,
    PHOTO_NAMESPACE,
    PHOTO_OPERATION_TYPES,
    PhotoSourceParameters,
)
from app.schemas.operations_video import VIDEO_NAMESPACE, VIDEO_OPERATION_TYPES

MEDIA_READY = "ready"
IMAGE_CONTENT_TYPE_PREFIX = "image/"
VIDEO_CONTENT_TYPE_PREFIX = "video/"
AUDIO_CONTENT_TYPE_PREFIX = "audio/"

# check(db, project, type, parameters): raises ApiError 422 when the validated
# parameters do not fit the project (media, clips, regions).
ContextCheck = Callable[[Session, Project, str, BaseModel], None]


def _check_photo(db: Session, project: Project, type: str, model: BaseModel) -> None:
    if isinstance(model, PhotoSourceParameters):
        check_source_media(db, project, model.media_id)
    elif type in PHOTO_LAYER_TYPES:
        from app.services.projects_photo import check_photo_layer_operation  # noqa: PLC0415 (cycle)

        check_photo_layer_operation(db, project, model)


def _check_video(db: Session, project: Project, type: str, model: BaseModel) -> None:
    from app.services.projects_video import check_video_operation  # noqa: PLC0415 (cycle)

    check_video_operation(db, project, type, model)


def _check_audio(db: Session, project: Project, type: str, model: BaseModel) -> None:
    from app.services.projects_audio import check_audio_operation  # noqa: PLC0415 (cycle)

    check_audio_operation(db, project, type, model)


@dataclass(frozen=True)
class Namespace:
    prefix: str
    types: dict[str, type[OperationParameters]]
    legacy: frozenset[str]
    check: ContextCheck


NAMESPACES: tuple[Namespace, ...] = (
    Namespace(PHOTO_NAMESPACE, PHOTO_OPERATION_TYPES, LEGACY_PHOTO_TYPES, _check_photo),
    Namespace(VIDEO_NAMESPACE, VIDEO_OPERATION_TYPES, frozenset(), _check_video),
    Namespace(AUDIO_NAMESPACE, AUDIO_OPERATION_TYPES, frozenset(), _check_audio),
)

# Every registered type -> its parameters model.
REGISTERED_TYPES: dict[str, type[OperationParameters]] = {
    type: model for namespace in NAMESPACES for type, model in namespace.types.items()
}


def namespace_of(type: str) -> Namespace | None:
    return next((n for n in NAMESPACES if type.startswith(n.prefix)), None)


def parse_parameters(type: str, parameters: dict[str, Any]) -> BaseModel:
    """The validated parameters of a registered type (ValidationError otherwise).

    Strict JSON validation: numbers must be JSON numbers, booleans JSON booleans.
    """
    model = REGISTERED_TYPES[type]
    return model.model_validate_json(json.dumps(parameters), strict=True)


def parse_photo_parameters(type: str, parameters: dict[str, Any]) -> BaseModel:
    """The validated parameters of a registered photo type (ValidationError otherwise)."""
    if type not in PHOTO_OPERATION_TYPES:
        raise KeyError(type)
    return parse_parameters(type, parameters)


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
        f"Les paramètres ne sont pas valides pour le type d'opération {type}.",
        details=details,
    )


def parameter_error(code: str, message: str, field: str, **extra: object) -> ApiError:
    """422 ``code`` with one detail located at ``parameters.<field>``."""
    return ApiError(
        422,
        code,
        message,
        details=[{"location": ["body", "parameters", field], "message": message}],
        **extra,
    )


def check_media(
    db: Session,
    project: Project,
    media_id: uuid.UUID,
    *,
    content_type_prefix: str,
    wrong_type_code: str,
    wrong_type_message: str,
) -> Media:
    """The media must exist, belong to the project's owner, have the expected type and be
    ready. Another user's media is reported exactly like a missing one."""
    media = db.scalar(select(Media).where(Media.id == media_id, Media.owner_id == project.owner_id))
    if media is None:
        raise parameter_error("media_not_found", "Le média n'existe pas.", "media_id")
    if not media.content_type.lower().startswith(content_type_prefix):
        raise parameter_error(wrong_type_code, wrong_type_message, "media_id")
    if media.status != MEDIA_READY:
        raise parameter_error(
            "media_not_ready", "Le média n'est pas prêt (envoi ou traitement en cours).", "media_id"
        )
    return media


def check_source_media(db: Session, project: Project, media_id: uuid.UUID) -> Media:
    """A ready image of the project's owner (photo.source)."""
    return check_media(
        db,
        project,
        media_id,
        content_type_prefix=IMAGE_CONTENT_TYPE_PREFIX,
        wrong_type_code="media_not_an_image",
        wrong_type_message="Le média n'est pas une image.",
    )


def media_duration_ms(db: Session, project: Project, media_id: uuid.UUID | None) -> int | None:
    """The recorded duration of a media of the project's owner, or None if unknown or gone."""
    if media_id is None:
        return None
    return db.scalar(
        select(Media.duration_ms).where(Media.id == media_id, Media.owner_id == project.owner_id)
    )


def check_within_media(field: str, value: int | None, duration_ms: int | None) -> None:
    """422 time_outside_media unless ``value`` < the media duration (when it is known).

    For a start point (in_ms, start_ms, a split point); end points use
    check_end_within_media.
    """
    if duration_ms is None or value is None:
        return
    if value >= duration_ms:
        raise parameter_error(
            "time_outside_media",
            f"{field} doit être inférieur à la durée du média ({duration_ms} ms).",
            field,
            media_duration_ms=duration_ms,
        )


def check_end_within_media(field: str, value: int | None, duration_ms: int | None) -> None:
    """Like check_within_media for an end point, which may equal the duration."""
    if duration_ms is None or value is None:
        return
    if value > duration_ms:
        raise parameter_error(
            "time_outside_media",
            f"{field} ne doit pas dépasser la durée du média ({duration_ms} ms).",
            field,
            media_duration_ms=duration_ms,
        )


def validate_parameters(
    db: Session, project: Project, type: str, parameters: dict[str, Any]
) -> dict[str, Any]:
    """The parameters to store for ``type``, or ApiError 422."""
    namespace = namespace_of(type)
    if namespace is None or type in namespace.legacy:
        return parameters
    if type not in namespace.types:
        studio = namespace.prefix.rstrip(".")
        raise ApiError(
            422,
            "unknown_operation_type",
            f"Type d'opération {studio} inconnu : {type}.",
            known_types=sorted(namespace.types),
        )
    try:
        model = parse_parameters(type, parameters)
    except ValidationError as error:
        raise _invalid_parameters(type, error) from None
    namespace.check(db, project, type, model)
    return model.model_dump(mode="json", exclude_unset=True)
