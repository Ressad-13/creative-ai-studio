"""Generation presets API (/api/v1/generation-presets): saved prompts and parameters."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Body, Response, status

from app.api.deps import CurrentUser, DbSession, rate_limit
from app.core.errors import ApiError
from app.models.generation_presets import GenerationPreset as PresetRecord
from app.schemas.errors import error_responses
from app.schemas.generation_presets import (
    GenerationPreset,
    GenerationPresetCreate,
    GenerationPresetList,
    GenerationPresetUpdate,
)
from app.services import generation_presets as presets_service
from app.services.generation import GenerationError

router = APIRouter(prefix="/api/v1/generation-presets", tags=["generations"])


def _limit(name: str, limit: int):
    return Annotated[
        None, rate_limit(f"generation_presets_{name}", limit=limit, window_seconds=60, per="user")
    ]


ListLimit = _limit("list", 600)
CreateLimit = _limit("create", 120)
UpdateLimit = _limit("update", 120)
DeleteLimit = _limit("delete", 120)


def _out(preset: PresetRecord) -> GenerationPreset:
    return GenerationPreset(
        id=preset.id,
        name=preset.name,
        kind=preset.kind,  # type: ignore[arg-type]
        prompt=preset.prompt,
        parameters=dict(preset.parameters or {}),
        created_at=preset.created_at,
        updated_at=preset.updated_at,
    )


def _raise(error: GenerationError) -> None:
    raise ApiError(error.status_code, error.code, error.message, **error.extra) from error


@router.get(
    "",
    response_model=GenerationPresetList,
    responses=error_responses(401, 429),
    summary="List my generation presets, by name",
)
def list_presets(db: DbSession, user: CurrentUser, _limit: ListLimit) -> GenerationPresetList:
    return GenerationPresetList(items=[_out(p) for p in presets_service.list_presets(db, user.id)])


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=GenerationPreset,
    responses=error_responses(401, 409, 422, 429),
    summary="Save a prompt and its parameters as a preset",
    description="409 preset_name_taken when the name is used; 409 preset_limit_reached.",
)
def create_preset(
    body: Annotated[GenerationPresetCreate, Body()],
    db: DbSession,
    user: CurrentUser,
    _limit: CreateLimit,
) -> GenerationPreset:
    try:
        preset = presets_service.create_preset(
            db,
            user.id,
            name=body.name,
            kind=body.kind,
            prompt=body.prompt,
            parameters=body.parameters,
        )
    except GenerationError as error:
        _raise(error)
    return _out(preset)


@router.patch(
    "/{preset_id}",
    response_model=GenerationPreset,
    responses=error_responses(401, 404, 409, 422, 429),
    summary="Rename a preset or change its prompt or parameters",
)
def update_preset(
    preset_id: uuid.UUID,
    body: Annotated[GenerationPresetUpdate, Body()],
    db: DbSession,
    user: CurrentUser,
    _limit: UpdateLimit,
) -> GenerationPreset:
    try:
        preset = presets_service.get_owned(db, preset_id, user.id)
        preset = presets_service.update_preset(
            db, preset, name=body.name, prompt=body.prompt, parameters=body.parameters
        )
    except GenerationError as error:
        _raise(error)
    return _out(preset)


@router.delete(
    "/{preset_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(401, 404, 429),
    summary="Delete a preset",
)
def delete_preset(
    preset_id: uuid.UUID, db: DbSession, user: CurrentUser, _limit: DeleteLimit
) -> Response:
    try:
        presets_service.delete_preset(db, presets_service.get_owned(db, preset_id, user.id))
    except GenerationError as error:
        _raise(error)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
