"""Projects and their non-destructive edit history (PRJ-001, PRJ-013).

A project's state is its original media plus the ordered list of its
operations: original media are never modified. Operations are append-only and
numbered 1..n by the server (``sequence``, unique per project); the project's
``head_sequence`` is the number of the last one. Undo and version restore are
themselves operations (type ``history.revert``), so history is never rewritten.
Versions are named pointers into that history.
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import JSON, CheckConstraint, ForeignKey, Index, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, Timestamps, UUIDPrimaryKey, utcnow

PROJECT_KINDS = ("photo", "video", "audio", "mixed")

# JSON on SQLite, JSONB on PostgreSQL.
JSONObject = JSON().with_variant(JSONB(), "postgresql")


class Project(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint(
            "kind IN (" + ", ".join(f"'{kind}'" for kind in PROJECT_KINDS) + ")", name="kind"
        ),
        CheckConstraint("head_sequence >= 0", name="head_sequence_non_negative"),
        Index("ix_projects_owner_id_updated_at", "owner_id", "updated_at"),
    )

    # Indexed by ix_projects_owner_id_updated_at (listing order).
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(10))
    # Optimistic concurrency (API_CONTRACTS.md section 4).
    version: Mapped[int] = mapped_column(default=1)
    # Sequence of the last operation; 0 when the project has none.
    head_sequence: Mapped[int] = mapped_column(default=0)
    # Set while the project is in the trash.
    deleted_at: Mapped[datetime | None] = mapped_column(default=None)


class ProjectOperation(UUIDPrimaryKey, Base):
    __tablename__ = "project_operations"
    __table_args__ = (
        # Never two operations with the same number in a project, whatever the race.
        UniqueConstraint("project_id", "sequence", name="uq_project_operations_sequence"),
        # Idempotency of client retries.
        UniqueConstraint(
            "project_id", "client_operation_id", name="uq_project_operations_client_operation_id"
        ),
        CheckConstraint("sequence >= 1", name="sequence_positive"),
    )

    # Indexed by uq_project_operations_sequence.
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    sequence: Mapped[int]
    type: Mapped[str] = mapped_column(String(100))
    parameters: Mapped[dict[str, Any]] = mapped_column(JSONObject)
    client_operation_id: Mapped[uuid.UUID]
    author_device: Mapped[str | None] = mapped_column(String(100), default=None)
    created_at: Mapped[datetime] = mapped_column(default=utcnow)


class ProjectVersion(UUIDPrimaryKey, Base):
    __tablename__ = "project_versions"
    __table_args__ = (CheckConstraint("sequence >= 0", name="sequence_non_negative"),)

    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(200))
    # Head sequence of the project when the version was created.
    sequence: Mapped[int]
    created_at: Mapped[datetime] = mapped_column(default=utcnow)
