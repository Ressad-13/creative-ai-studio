"""Generation presets of a user: saved prompts and parameters (no engine needed)."""

from __future__ import annotations

import uuid
from typing import Any

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.generation_presets import GenerationPreset
from app.schemas.generation_presets import validated_parameters
from app.services.generation import GenerationError

MAX_PRESETS_PER_USER = 200


def list_presets(db: Session, owner_id: uuid.UUID) -> list[GenerationPreset]:
    return list(
        db.scalars(
            select(GenerationPreset)
            .where(GenerationPreset.owner_id == owner_id)
            .order_by(GenerationPreset.name, GenerationPreset.id)
        )
    )


def get_owned(db: Session, preset_id: uuid.UUID, owner_id: uuid.UUID) -> GenerationPreset:
    preset = db.get(GenerationPreset, preset_id)
    if preset is None or preset.owner_id != owner_id:
        raise GenerationError(404, "not_found", "Préréglage introuvable.")
    return preset


def _commit(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise GenerationError(
            409, "preset_name_taken", "Tu as déjà un préréglage avec ce nom."
        ) from None


def create_preset(
    db: Session,
    owner_id: uuid.UUID,
    *,
    name: str,
    kind: str,
    prompt: str,
    parameters: dict[str, Any],
) -> GenerationPreset:
    count = db.scalar(
        select(func.count())
        .select_from(GenerationPreset)
        .where(GenerationPreset.owner_id == owner_id)
    )
    if (count or 0) >= MAX_PRESETS_PER_USER:
        raise GenerationError(
            409,
            "preset_limit_reached",
            (f"Au maximum {MAX_PRESETS_PER_USER} préréglages par utilisateur."),
        )
    preset = GenerationPreset(
        owner_id=owner_id, name=name, kind=kind, prompt=prompt, parameters=parameters
    )
    db.add(preset)
    _commit(db)
    return preset


def update_preset(
    db: Session,
    preset: GenerationPreset,
    *,
    name: str | None,
    prompt: str | None,
    parameters: dict[str, Any] | None,
) -> GenerationPreset:
    if name is not None:
        preset.name = name
    if prompt is not None:
        preset.prompt = prompt
    if parameters is not None:
        try:
            preset.parameters = validated_parameters(preset.kind, parameters)
        except ValidationError as error:
            raise GenerationError(
                422, "invalid_parameters", "Les paramètres ne sont pas valides pour ce type."
            ) from error
    _commit(db)
    return preset


def delete_preset(db: Session, preset: GenerationPreset) -> None:
    db.delete(preset)
    db.commit()
