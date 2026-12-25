"""Append-only operation log of a project (PRJ-013), undo, redo and version restore.

Concurrency: an operation is appended with a conditional UPDATE of the
project (``head_sequence = base_sequence``), which moves the head, the version
and updated_at in the same transaction as the INSERT of the operation. Of two
clients based on the same head, the second UPDATE matches no row (PostgreSQL
re-checks the condition after the first commits; SQLite serializes writers),
so it gets 409 sequence_conflict. The unique constraint on
(project_id, sequence) is the last safety net, and the one on
(project_id, client_operation_id) makes retries idempotent even when they race.

History is never rewritten: undo, redo and version restore append an
operation of type ``history.revert`` whose ``to_sequence`` names the state to
return to (``analyze_history`` defines how a log resolves).
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from typing import Any, Protocol

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import utcnow
from app.core.errors import ApiError
from app.models.projects import Project, ProjectOperation, ProjectVersion
from app.services.operations_types import validate_parameters
from app.services.projects import decode_cursor, encode_cursor, ensure_not_in_trash

REVERT_TYPE = "history.revert"
RESERVED_NAMESPACE = "history."
# A version restore records the restored version in its history.revert
# parameters (since wave D): {"to_sequence": n, "version_id": "<uuid>"}.
VERSION_ID_KEY = "version_id"


def is_reserved_type(type: str) -> bool:
    return type.startswith(RESERVED_NAMESPACE)


def reserved_type() -> ApiError:
    return ApiError(
        422,
        "reserved_operation_type",
        (
            "Les types d'opération de l'espace « history. » ne sont créés que par annuler, "
            "rétablir et la restauration d'une version."
        ),
    )


def sequence_conflict(head_sequence: int) -> ApiError:
    return ApiError(
        409,
        "sequence_conflict",
        "Le projet a des opérations plus récentes ; récupère-les et réessaie depuis la dernière.",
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
    allow_reserved: bool = False,
) -> tuple[ProjectOperation, bool]:
    """Append an operation at ``base_sequence + 1``.

    Returns ``(operation, created)``: ``created`` is False when the
    client_operation_id was already stored (idempotent retry). The caller commits.
    Types in the ``history.`` namespace are written by the server only; the
    parameters of registered types are validated and normalized
    (services/operations_types.py, 422 otherwise).
    """
    if not allow_reserved and is_reserved_type(type):
        raise reserved_type()
    existing = find_by_client_id(db, project, client_operation_id)
    if existing is not None:
        return existing, False
    ensure_not_in_trash(project)
    if base_sequence != project.head_sequence:
        raise sequence_conflict(project.head_sequence)
    if not allow_reserved:
        parameters = validate_parameters(db, project, type, parameters)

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


def load_log(db: Session, project: Project, up_to: int) -> list[Any]:
    """Rows (sequence, type, parameters) of the log up to ``up_to``, in order."""
    return list(
        db.execute(
            select(ProjectOperation.sequence, ProjectOperation.type, ProjectOperation.parameters)
            .where(ProjectOperation.project_id == project.id, ProjectOperation.sequence <= up_to)
            .order_by(ProjectOperation.sequence)
        ).all()
    )


def _history_up_to(db: Session, project: Project, sequence: int) -> HistoryState:
    return analyze_history(load_log(db, project, sequence))


def _append_revert(
    db: Session,
    project: Project,
    *,
    base_sequence: int,
    client_operation_id: uuid.UUID,
    author_device: str | None,
    target: Callable[[HistoryState], int | None],
    nothing: ApiError,
) -> tuple[ProjectOperation, bool]:
    existing = find_by_client_id(db, project, client_operation_id)
    if existing is not None:
        return existing, False
    ensure_not_in_trash(project)
    if base_sequence != project.head_sequence:
        raise sequence_conflict(project.head_sequence)
    # The history up to base_sequence: the append below only succeeds if it is still the head.
    to_sequence = target(_history_up_to(db, project, base_sequence))
    if to_sequence is None:
        raise nothing
    return append_operation(
        db,
        project,
        type=REVERT_TYPE,
        parameters={"to_sequence": to_sequence},
        base_sequence=base_sequence,
        client_operation_id=client_operation_id,
        author_device=author_device,
        allow_reserved=True,
    )


def undo(
    db: Session,
    project: Project,
    *,
    base_sequence: int,
    client_operation_id: uuid.UUID,
    author_device: str | None = None,
) -> tuple[ProjectOperation, bool]:
    """Append history.revert to the state before the most recent effective edit."""
    return _append_revert(
        db,
        project,
        base_sequence=base_sequence,
        client_operation_id=client_operation_id,
        author_device=author_device,
        target=lambda history: history.undo_target,
        nothing=ApiError(409, "nothing_to_undo", "Le projet n'a plus de modification à annuler."),
    )


def redo(
    db: Session,
    project: Project,
    *,
    base_sequence: int,
    client_operation_id: uuid.UUID,
    author_device: str | None = None,
) -> tuple[ProjectOperation, bool]:
    """Append history.revert to the most recently undone state."""
    return _append_revert(
        db,
        project,
        base_sequence=base_sequence,
        client_operation_id=client_operation_id,
        author_device=author_device,
        target=lambda history: history.redo_target,
        nothing=ApiError(
            409,
            "nothing_to_redo",
            (
                "Il n'y a rien à rétablir (aucune annulation, ou une nouvelle modification a été "
                "faite depuis)."
            ),
        ),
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
    """Append history.revert to the state of a named version (clears redo)."""
    return append_operation(
        db,
        project,
        type=REVERT_TYPE,
        parameters={"to_sequence": version.sequence, VERSION_ID_KEY: str(version.id)},
        base_sequence=base_sequence,
        client_operation_id=client_operation_id,
        author_device=author_device,
        allow_reserved=True,
    )


# project_operations.sequence is an INTEGER column (PostgreSQL maximum 2**31 - 1).
MAX_SEQUENCE = 2**31 - 1


def list_operations(
    db: Session, project: Project, *, after_sequence: int, limit: int, cursor: str | None
) -> tuple[list[ProjectOperation], str | None]:
    """Operations with a sequence above ``after_sequence`` (or the cursor), in order."""
    if cursor is not None:
        after = decode_cursor(cursor, {"s"})["s"]
        if not isinstance(after, int) or isinstance(after, bool) or not 0 <= after <= MAX_SEQUENCE:
            raise ApiError(422, "invalid_cursor", "Le curseur est invalide.")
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


class LogEntry(Protocol):
    sequence: int
    type: str
    parameters: dict[str, Any]


@dataclass
class HistoryState:
    """What a log resolves to.

    A state is identified by its *tip*: the sequence of its most recent
    effective edit (0 for the empty state). Every non-empty state equals the
    state at its tip, so ``to_sequence = tip`` returns to it, and the state
    before an edit e is the state at e - 1.
    """

    tip: int = 0
    # Tip of the state each regular edit was applied to.
    parent: dict[int, int] = field(default_factory=dict)
    # Tips of the undone states, most recent last.
    redo_stack: list[int] = field(default_factory=list)

    @property
    def undo_target(self) -> int | None:
        return self.tip - 1 if self.tip else None

    @property
    def redo_target(self) -> int | None:
        return self.redo_stack[-1] if self.redo_stack else None

    def effective(self) -> list[int]:
        chain, tip = [], self.tip
        while tip:
            chain.append(tip)
            tip = self.parent[tip]
        return chain[::-1]


def analyze_history(operations: Iterable[LogEntry]) -> HistoryState:
    """Resolve a complete log, ordered by sequence from 1 (reference semantics for clients).

    * A regular operation n applies on top of the current state; it clears redo.
    * A history.revert operation makes the state equal to the state at its
      to_sequence.
      - With a version_id (a version restore): redo is cleared, whatever state
        it lands on, even the state an undo or a redo would have reached.
      - Otherwise (undo, redo, and restores written before version_id was
        recorded) it is classified from the states it moves between: back to
        the state before the current tip is an undo (the current state can be
        redone), to the most recently undone state is a redo, to the current
        state changes nothing, anything else clears redo.
    """
    history = HistoryState()
    tips = [0]  # tips[n]: tip of the state at sequence n
    for operation in operations:
        sequence = operation.sequence
        if sequence != len(tips):
            raise ValueError("operations must be complete and ordered by sequence")
        if operation.type == REVERT_TYPE:
            target = operation.parameters.get("to_sequence")
            if isinstance(target, bool) or not isinstance(target, int):
                raise ValueError(f"invalid to_sequence in operation {sequence}")
            if not 0 <= target < sequence:
                raise ValueError(f"invalid to_sequence in operation {sequence}")
            restore = operation.parameters.get(VERSION_ID_KEY) is not None
            _apply_revert(history, tips[target], restore=restore)
        else:
            history.parent[sequence] = history.tip
            history.tip = sequence
            history.redo_stack.clear()
        tips.append(history.tip)
    return history


def _apply_revert(history: HistoryState, new_tip: int, *, restore: bool) -> None:
    current = history.tip
    if restore:
        history.redo_stack.clear()
    elif new_tip == current:
        pass
    elif current and new_tip == history.parent[current]:
        history.redo_stack.append(current)
    elif history.redo_stack and new_tip == history.redo_stack[-1]:
        history.redo_stack.pop()
    else:
        history.redo_stack.clear()
    history.tip = new_tip


def effective_sequences(operations: Iterable[LogEntry]) -> list[int]:
    """Sequences of the edits that make up the state at the last operation."""
    return analyze_history(operations).effective()
