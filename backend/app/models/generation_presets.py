"""Saved prompts and parameters of a user (generation presets), reused in the studio."""

import uuid
from typing import Any

from sqlalchemy import CheckConstraint, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, Timestamps, UUIDPrimaryKey
from app.models.generation import GENERATION_KINDS, PROMPT_MAX_LENGTH, JSONValue

PRESET_NAME_MAX_LENGTH = 80


class GenerationPreset(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "generation_presets"
    __table_args__ = (
        CheckConstraint(
            "kind IN (" + ", ".join(f"'{kind}'" for kind in GENERATION_KINDS) + ")", name="kind"
        ),
        UniqueConstraint("owner_id", "name", name="uq_generation_presets_owner_id_name"),
    )

    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(PRESET_NAME_MAX_LENGTH))
    kind: Mapped[str] = mapped_column(String(10))
    prompt: Mapped[str] = mapped_column(String(PROMPT_MAX_LENGTH))
    parameters: Mapped[dict[str, Any]] = mapped_column(JSONValue)
