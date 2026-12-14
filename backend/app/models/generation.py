"""AI generation requests (backend-generation track, G1).

A generation is a user's request (kind, prompt, parameters, optional input media)
executed by one background job of type ``generation.run``
(app/services/generation.py). Its status, progress and error are those of its
job (never duplicated here, so they cannot disagree); its result is a new media of
the owner (``result_media_id``), set in the transaction that marks the job
succeeded. Nothing is stored when the server has no generation engine.
"""

import uuid
from typing import Any

from sqlalchemy import JSON, CheckConstraint, ForeignKey, Index, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, Timestamps, UUIDPrimaryKey

GENERATION_KINDS = ("image", "video")
PROMPT_MAX_LENGTH = 2000

# JSON on SQLite, JSONB on PostgreSQL.
JSONValue = JSON().with_variant(JSONB(), "postgresql")


class Generation(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "generations"
    __table_args__ = (
        CheckConstraint(
            "kind IN (" + ", ".join(f"'{kind}'" for kind in GENERATION_KINDS) + ")", name="kind"
        ),
        # Client retries with the same Idempotency-Key return the first request.
        UniqueConstraint("owner_id", "idempotency_key", name="uq_generations_idempotency_key"),
        Index("ix_generations_owner_id_created_at", "owner_id", "created_at"),
    )

    # Indexed by ix_generations_owner_id_created_at (listing order).
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    project_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("projects.id", ondelete="SET NULL"), default=None, index=True
    )
    kind: Mapped[str] = mapped_column(String(10))
    prompt: Mapped[str] = mapped_column(String(PROMPT_MAX_LENGTH))
    parameters: Mapped[dict[str, Any]] = mapped_column(JSONValue)
    # Media ids (strings), in the order the client gave them.
    input_media_ids: Mapped[list[str]] = mapped_column(JSONValue)
    # Name of the engine configured when the request was accepted.
    engine: Mapped[str] = mapped_column(String(50))
    # The job running the request: its status is the generation's status.
    job_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("jobs.id", ondelete="CASCADE"), unique=True
    )
    result_media_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("media.id", ondelete="SET NULL"), default=None
    )
    idempotency_key: Mapped[str | None] = mapped_column(String(100), default=None)
    # Requests created together (POST /api/v1/generations/batch) share a batch id.
    batch_id: Mapped[uuid.UUID | None] = mapped_column(default=None, index=True)
