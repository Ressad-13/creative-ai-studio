"""Projects, trash, duplication and named versions (PRJ-001 to PRJ-004, PRJ-016, PRJ-017).

Every lookup is filtered by owner: another user's project or version is
reported as not found. Functions flush; the route commits.
"""

from __future__ import annotations

import base64
import binascii
import json
import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import and_, delete, insert, or_, select
from sqlalchemy.orm import Session

from app.core.database import utcnow
from app.core.errors import ApiError
from app.models.projects import Project, ProjectOperation, ProjectVersion
from app.models.users import User

COPY_SUFFIX = " (copy)"
NAME_MAX_LENGTH = 200

# Projects stay this long in the trash before purge_trash deletes them for good.
TRASH_RETENTION = timedelta(days=30)
# Projects deleted per purge_trash call (bounds one transaction).
TRASH_PURGE_BATCH_SIZE = 500


# --- Errors ------------------------------------------------------------------


def project_not_found() -> ApiError:
    return ApiError(404, "not_found", "Projet introuvable.")


def version_not_found() -> ApiError:
    return ApiError(404, "not_found", "Version introuvable.")


def project_in_trash() -> ApiError:
    return ApiError(
        409,
        "project_in_trash",
        ("Le projet est dans la corbeille ; restaure-le avant de le modifier."),
    )


def ensure_not_in_trash(project: Project) -> None:
    if project.deleted_at is not None:
        raise project_in_trash()


def check_version(project: Project, expected: int | None) -> None:
    """Optimistic concurrency: ``expected`` comes from If-Match (None: no check)."""
    if expected is not None and expected != project.version:
        raise ApiError(
            409,
            "version_conflict",
            "Le projet a été modifié ailleurs ; recharge-le et réessaie.",
            current_version=project.version,
        )


# --- Opaque cursors ----------------------------------------------------------


def encode_cursor(values: dict[str, Any]) -> str:
    raw = json.dumps(values, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_cursor(cursor: str, keys: set[str]) -> dict[str, Any]:
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        values = json.loads(base64.urlsafe_b64decode(padded.encode()))
    except (ValueError, binascii.Error, UnicodeDecodeError):
        values = None
    if not isinstance(values, dict) or set(values) != keys:
        raise ApiError(422, "invalid_cursor", "Le curseur est invalide.")
    return values


def _time_id_cursor(created_or_updated: datetime, item_id: uuid.UUID) -> str:
    return encode_cursor({"t": created_or_updated.isoformat(), "id": str(item_id)})


def _decode_time_id_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    values = decode_cursor(cursor, {"t", "id"})
    try:
        moment = datetime.fromisoformat(values["t"])
        item_id = uuid.UUID(values["id"])
    except (TypeError, ValueError) as error:
        raise ApiError(422, "invalid_cursor", "Le curseur est invalide.") from error
    if moment.tzinfo is None:
        raise ApiError(422, "invalid_cursor", "Le curseur est invalide.")
    return moment, item_id


# --- Projects ----------------------------------------------------------------


def get_owned_project(db: Session, owner: User, project_id: uuid.UUID) -> Project:
    project = db.scalar(
        select(Project).where(Project.id == project_id, Project.owner_id == owner.id)
    )
    if project is None:
        raise project_not_found()
    return project


def list_projects(
    db: Session,
    owner: User,
    *,
    limit: int,
    cursor: str | None,
    include_deleted: bool = False,
    only_deleted: bool = False,
) -> tuple[list[Project], str | None]:
    """Most recently updated first, then by id; keyset pagination."""
    query = select(Project).where(Project.owner_id == owner.id)
    if only_deleted:
        query = query.where(Project.deleted_at.is_not(None))
    elif not include_deleted:
        query = query.where(Project.deleted_at.is_(None))
    if cursor is not None:
        updated_at, project_id = _decode_time_id_cursor(cursor)
        query = query.where(
            or_(
                Project.updated_at < updated_at,
                and_(Project.updated_at == updated_at, Project.id > project_id),
            )
        )
    rows = list(db.scalars(query.order_by(Project.updated_at.desc(), Project.id).limit(limit + 1)))
    if len(rows) <= limit:
        return rows, None
    rows = rows[:limit]
    return rows, _time_id_cursor(rows[-1].updated_at, rows[-1].id)


def create_project(db: Session, owner: User, *, name: str, kind: str) -> Project:
    now = utcnow()
    project = Project(
        owner_id=owner.id,
        name=name,
        kind=kind,
        version=1,
        head_sequence=0,
        created_at=now,
        updated_at=now,
    )
    db.add(project)
    db.flush()
    return project


def _touch(project: Project) -> None:
    project.version += 1
    project.updated_at = utcnow()


def rename_project(db: Session, project: Project, *, name: str | None) -> Project:
    ensure_not_in_trash(project)
    if name is not None and name != project.name:
        project.name = name
        _touch(project)
        db.flush()
    return project


def move_to_trash(db: Session, project: Project) -> None:
    """Soft delete; idempotent for a project already in the trash."""
    if project.deleted_at is None:
        _touch(project)
        project.deleted_at = project.updated_at
        db.flush()


def restore_from_trash(db: Session, project: Project) -> Project:
    if project.deleted_at is None:
        raise ApiError(409, "project_not_in_trash", "Le projet n'est pas dans la corbeille.")
    project.deleted_at = None
    _touch(project)
    db.flush()
    return project


def delete_permanently(db: Session, project: Project) -> None:
    """Remove a project from the trash with its operations and versions."""
    if project.deleted_at is None:
        raise ApiError(
            409,
            "project_not_in_trash",
            (
                "Seul un projet dans la corbeille peut être supprimé définitivement ; mets-le "
                "d'abord à la corbeille."
            ),
        )
    db.execute(delete(ProjectOperation).where(ProjectOperation.project_id == project.id))
    db.execute(delete(ProjectVersion).where(ProjectVersion.project_id == project.id))
    db.delete(project)
    db.flush()


def purge_trash(
    db: Session,
    *,
    retention: timedelta = TRASH_RETENTION,
    now: datetime | None = None,
    batch_size: int = TRASH_PURGE_BATCH_SIZE,
) -> int:
    """Permanently delete projects trashed more than ``retention`` ago, every owner.

    Their operations and versions go with them; media attached to them stay in
    the library (media.project_id is set to NULL by the database). Deletes at
    most ``batch_size`` projects, oldest trash first, and returns how many: call
    again while it returns ``batch_size``. Flushes; the caller commits.
    """
    if retention < timedelta(0):
        raise ValueError("retention must not be negative")
    if batch_size < 1:
        raise ValueError("batch_size must be at least 1")
    cutoff = (now or utcnow()) - retention
    candidates = (
        select(Project.id)
        .where(Project.deleted_at.is_not(None), Project.deleted_at < cutoff)
        .order_by(Project.deleted_at, Project.id)
        .limit(batch_size)
    )
    # The condition is checked again by the DELETE itself, so a project restored
    # meanwhile is kept; its operations and versions follow (ON DELETE CASCADE,
    # and explicitly below for clarity).
    ids = list(
        db.scalars(
            delete(Project)
            .where(
                Project.id.in_(candidates.scalar_subquery()),
                Project.deleted_at.is_not(None),
                Project.deleted_at < cutoff,
            )
            .returning(Project.id)
            .execution_options(synchronize_session=False)
        )
    )
    if not ids:
        return 0
    db.execute(delete(ProjectOperation).where(ProjectOperation.project_id.in_(ids)))
    db.execute(delete(ProjectVersion).where(ProjectVersion.project_id.in_(ids)))
    # Objects of the purged projects still in the session must not be written again.
    purged = set(ids)
    for obj in list(db.identity_map.values()):
        if isinstance(obj, Project) and obj.id in purged:
            db.expunge(obj)
        elif isinstance(obj, ProjectOperation | ProjectVersion) and obj.project_id in purged:
            db.expunge(obj)
    db.flush()
    return len(ids)


def copy_name(name: str) -> str:
    return name[: NAME_MAX_LENGTH - len(COPY_SUFFIX)] + COPY_SUFFIX


def duplicate_project(db: Session, project: Project, *, name: str | None) -> Project:
    """A new project with a copy of the operations log and the versions (new ids)."""
    ensure_not_in_trash(project)
    now = utcnow()
    copy = Project(
        owner_id=project.owner_id,
        name=name or copy_name(project.name),
        kind=project.kind,
        version=1,
        head_sequence=project.head_sequence,
        created_at=now,
        updated_at=now,
    )
    db.add(copy)
    db.flush()
    operations = [
        {
            "id": uuid.uuid4(),
            "project_id": copy.id,
            "sequence": op.sequence,
            "type": op.type,
            "parameters": op.parameters,
            # Idempotency keys are scoped to a project, so the copy keeps them.
            "client_operation_id": op.client_operation_id,
            "author_device": op.author_device,
            "created_at": op.created_at,
        }
        for op in db.scalars(
            select(ProjectOperation)
            .where(ProjectOperation.project_id == project.id)
            .order_by(ProjectOperation.sequence)
        )
    ]
    if operations:
        db.execute(insert(ProjectOperation), operations)
    versions = [
        {
            "id": uuid.uuid4(),
            "project_id": copy.id,
            "name": version.name,
            "sequence": version.sequence,
            "created_at": version.created_at,
        }
        for version in db.scalars(
            select(ProjectVersion).where(ProjectVersion.project_id == project.id)
        )
    ]
    if versions:
        db.execute(insert(ProjectVersion), versions)
    db.flush()
    return copy


# --- Versions (named snapshots of the history) -------------------------------


def create_version(db: Session, project: Project, *, name: str) -> ProjectVersion:
    ensure_not_in_trash(project)
    version = ProjectVersion(
        project_id=project.id, name=name, sequence=project.head_sequence, created_at=utcnow()
    )
    db.add(version)
    db.flush()
    return version


def get_version(db: Session, project: Project, version_id: uuid.UUID) -> ProjectVersion:
    version = db.scalar(
        select(ProjectVersion).where(
            ProjectVersion.id == version_id, ProjectVersion.project_id == project.id
        )
    )
    if version is None:
        raise version_not_found()
    return version


def list_versions(
    db: Session, project: Project, *, limit: int, cursor: str | None
) -> tuple[list[ProjectVersion], str | None]:
    """Newest first, then by id; keyset pagination."""
    query = select(ProjectVersion).where(ProjectVersion.project_id == project.id)
    if cursor is not None:
        created_at, version_id = _decode_time_id_cursor(cursor)
        query = query.where(
            or_(
                ProjectVersion.created_at < created_at,
                and_(ProjectVersion.created_at == created_at, ProjectVersion.id > version_id),
            )
        )
    rows = list(
        db.scalars(
            query.order_by(ProjectVersion.created_at.desc(), ProjectVersion.id).limit(limit + 1)
        )
    )
    if len(rows) <= limit:
        return rows, None
    rows = rows[:limit]
    return rows, _time_id_cursor(rows[-1].created_at, rows[-1].id)


def delete_version(db: Session, project: Project, version: ProjectVersion) -> None:
    ensure_not_in_trash(project)
    db.delete(version)
    db.flush()
