"""Append-only operation log of a project (PRJ-013), undo and version restore.

Concurrency: an operation is appended with a conditional UPDATE of the
project (``head_sequence = base_sequence``), which moves the head, the version
and updated_at in the same transaction as the INSERT of the operation. Of two
clients based on the same head, the second UPDATE matches no row (PostgreSQL
re-checks the condition after the first commits; SQLite serializes writers),
so it gets 409 sequence_conflict. The unique constraint on
(project_id, sequence) is the last safety net, and the one on
(project_id, client_operation_id) makes retries idempotent even when they race.

History is never rewritten: undo and version restore append an operation of
type ``history.revert`` whose ``to_sequence`` names the state to return to.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import utcnow
from app.core.errors import ApiError
from app.models.projects import Project, ProjectOperation, ProjectVersion
from app.services.projects import decode_cursor, encode_cursor, ensure_not_in_trash

REVERT_TYPE = "history.revert"


def sequence_conflict(head_sequence: int) -> ApiError:
    return ApiError(
        409,
        "sequence_conflict",
        "The project has newer operations; fetch them and retry from the current head.",
        head_sequence=head_sequence,
    )


def find_by_client_id(
    db: Session, project: Project, client_operation_id: uuid.UUID
) -> ProjectOperation | None:
    return db.scalar(
        select(ProjectOperation).where(
            ProjectOperation.project_id == project.id,
            ProjectOperation.client_operation_id == client_operation_id,
        )
    )


def _replay_or_conflict(
    db: Session, project: Project, client_operation_id: uuid.UUID
) -> ProjectOperation:
    """After a lost race: the operation a retry already stored, or 409."""
    db.rollback()
    existing = find_by_client_id(db, project, client_operation_id)
    if existing is not None:
        return existing
    db.refresh(project)
    ensure_not_in_trash(project)
    raise sequence_conflict(project.head_sequence)


def append_operation(
    db: Session,
    project: Project,
    *,
    type: str,
    parameters: dict[str, Any],
    base_sequence: int,
    client_operation_id: uuid.UUID,
    author_device: str | None = None,
) -> tuple[ProjectOperation, bool]:
    """Append an operation at ``base_sequence + 1``.

    Returns ``(operation, created)``: ``created`` is False when the
    client_operation_id was already stored (idempotent retry). The caller commits.
    """
    existing = find_by_client_id(db, project, client_operation_id)
    if existing is not None:
        return existing, False
    ensure_not_in_trash(project)
    if base_sequence != project.head_sequence:
        raise sequence_conflict(project.head_sequence)

    result = db.execute(
        update(Project)
        .where(
            Project.id == project.id,
            Project.head_sequence == base_sequence,
            Project.deleted_at.is_(None),
        )
        .values(
            head_sequence=Project.head_sequence + 1,
            version=Project.version + 1,
            updated_at=utcnow(),
        )
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        return _replay_or_conflict(db, project, client_operation_id), False

    operation = ProjectOperation(
        project_id=project.id,
        sequence=base_sequence + 1,
        type=type,
        parameters=parameters,
        client_operation_id=client_operation_id,
        author_device=author_device,
        created_at=utcnow(),
    )
    db.add(operation)
    try:
        db.flush()
    except IntegrityError:
        return _replay_or_conflict(db, project, client_operation_id), False
    db.expire(project)
    return operation, True


def undo(
    db: Session,
    project: Project,
    *,
    base_sequence: int,
    client_operation_id: uuid.UUID,
    author_device: str | None = None,
) -> tuple[ProjectOperation, bool]:
    """Append history.revert to the state before the head (to_sequence = head - 1)."""
    existing = find_by_client_id(db, project, client_operation_id)
    if existing is not None:
        return existing, False
    ensure_not_in_trash(project)
    if base_sequence == 0 and project.head_sequence == 0:
        raise ApiError(409, "nothing_to_undo", "The project has no operation to undo.")
    return append_operation(
        db,
        project,
        type=REVERT_TYPE,
        # base_sequence is the head once the append succeeds.
        parameters={"to_sequence": base_sequence - 1},
        base_sequence=base_sequence,
        client_operation_id=client_operation_id,
        author_device=author_device,
    )


def restore_version(
    db: Session,
    project: Project,
    version: ProjectVersion,
    *,
    base_sequence: int,
    client_operation_id: uuid.UUID,
    author_device: str | None = None,
) -> tuple[ProjectOperation, bool]:
    """Append history.revert to the state of a named version."""
    return append_operation(
        db,
        project,
        type=REVERT_TYPE,
        parameters={"to_sequence": version.sequence},
        base_sequence=base_sequence,
        client_operation_id=client_operation_id,
        author_device=author_device,
    )


def list_operations(
    db: Session, project: Project, *, after_sequence: int, limit: int, cursor: str | None
) -> tuple[list[ProjectOperation], str | None]:
    """Operations with a sequence above ``after_sequence`` (or the cursor), in order."""
    if cursor is not None:
        after = decode_cursor(cursor, {"s"})["s"]
        if not isinstance(after, int) or isinstance(after, bool) or after < 0:
            raise ApiError(422, "invalid_cursor", "The cursor is invalid.")
        after_sequence = after
    rows = list(
        db.scalars(
            select(ProjectOperation)
            .where(
                ProjectOperation.project_id == project.id,
                ProjectOperation.sequence > after_sequence,
            )
            .order_by(ProjectOperation.sequence)
            .limit(limit + 1)
        )
    )
    if len(rows) <= limit:
        return rows, None
    rows = rows[:limit]
    return rows, encode_cursor({"s": rows[-1].sequence})


def effective_sequences(operations: list[ProjectOperation]) -> list[int]:
    """Sequences of the edits that make up the state at the last operation.

    Reference semantics of the log for clients: the state at sequence n is the
    state at n - 1 plus operation n, except that a history.revert operation
    makes the state at n equal to the state at its ``to_sequence``.
    ``operations`` must be the complete log, ordered by sequence from 1.
    """
    states: list[list[int]] = [[]]
    for operation in operations:
        if operation.sequence != len(states):
            raise ValueError("operations must be complete and ordered by sequence")
        if operation.type == REVERT_TYPE:
            target = operation.parameters.get("to_sequence")
            if not isinstance(target, int) or not 0 <= target < operation.sequence:
                raise ValueError(f"invalid to_sequence in operation {operation.sequence}")
            states.append(states[target])
        else:
            states.append([*states[-1], operation.sequence])
    return states[-1]
