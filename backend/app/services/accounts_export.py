"""Data export of the signed-in account (GET /api/v1/accounts/me/export).

Reads only rows owned by the user (``owner_id`` / ``user_id``); metadata only.
"""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.database import utcnow
from app.models.generation import Generation
from app.models.jobs import Job
from app.models.media import Media
from app.models.projects import Project, ProjectOperation, ProjectVersion
from app.models.users import AuthSession, User
from app.schemas.accounts_export import (
    AccountExport,
    ExportedAccount,
    ExportedGeneration,
    ExportedMedia,
    ExportedProject,
    ExportedProjectVersion,
    ExportedSession,
)
from app.services.accounts_sessions import device_label


def _sessions(db: Session, user: User, current: AuthSession) -> list[ExportedSession]:
    rows = db.scalars(
        select(AuthSession)
        .where(AuthSession.user_id == user.id)
        .order_by(AuthSession.created_at, AuthSession.id)
    )
    return [
        ExportedSession(
            id=row.id,
            device_label=device_label(row.user_agent),
            user_agent=row.user_agent,
            created_at=row.created_at,
            last_used_at=row.last_used_at,
            revoked_at=row.revoked_at,
            current=row.id == current.id,
        )
        for row in rows
    ]


def _projects(db: Session, user: User) -> list[ExportedProject]:
    projects = db.scalars(
        select(Project).where(Project.owner_id == user.id).order_by(Project.created_at, Project.id)
    ).all()
    ids = [project.id for project in projects]
    if not ids:
        return []
    counts = dict(
        db.execute(
            select(ProjectOperation.project_id, func.count())
            .where(ProjectOperation.project_id.in_(ids))
            .group_by(ProjectOperation.project_id)
        ).all()
    )
    versions: dict = {}
    for version in db.scalars(
        select(ProjectVersion)
        .where(ProjectVersion.project_id.in_(ids))
        .order_by(ProjectVersion.created_at, ProjectVersion.id)
    ):
        versions.setdefault(version.project_id, []).append(
            ExportedProjectVersion(
                id=version.id,
                name=version.name,
                sequence=version.sequence,
                created_at=version.created_at,
            )
        )
    return [
        ExportedProject(
            id=project.id,
            name=project.name,
            kind=project.kind,
            version=project.version,
            head_sequence=project.head_sequence,
            operation_count=counts.get(project.id, 0),
            versions=versions.get(project.id, []),
            deleted_at=project.deleted_at,
            created_at=project.created_at,
            updated_at=project.updated_at,
        )
        for project in projects
    ]


def _media(db: Session, user: User) -> list[ExportedMedia]:
    rows = db.scalars(
        select(Media).where(Media.owner_id == user.id).order_by(Media.created_at, Media.id)
    )
    return [
        ExportedMedia(
            id=row.id,
            project_id=row.project_id,
            filename=row.filename,
            content_type=row.content_type,
            size_bytes=row.size_bytes,
            checksum_sha256=row.checksum_sha256,
            status=row.status,
            width=row.width,
            height=row.height,
            duration_ms=row.duration_ms,
            created_at=row.created_at,
            updated_at=row.updated_at,
        )
        for row in rows
    ]


def _generations(db: Session, user: User) -> list[ExportedGeneration]:
    rows = db.execute(
        select(Generation, Job.status)
        .outerjoin(Job, Job.id == Generation.job_id)
        .where(Generation.owner_id == user.id)
        .order_by(Generation.created_at, Generation.id)
    ).all()
    return [
        ExportedGeneration(
            id=generation.id,
            project_id=generation.project_id,
            kind=generation.kind,
            prompt=generation.prompt,
            parameters=generation.parameters,
            input_media_ids=list(generation.input_media_ids),
            engine=generation.engine,
            status=job_status,
            result_media_id=generation.result_media_id,
            created_at=generation.created_at,
            updated_at=generation.updated_at,
        )
        for generation, job_status in rows
    ]


def build_export(db: Session, user: User, current: AuthSession) -> AccountExport:
    return AccountExport(
        exported_at=utcnow(),
        account=ExportedAccount(
            id=user.id,
            email=user.email,
            display_name=user.display_name,
            email_verified_at=user.email_verified_at,
            created_at=user.created_at,
            updated_at=user.updated_at,
            version=user.version,
        ),
        sessions=_sessions(db, user, current),
        projects=_projects(db, user),
        media=_media(db, user),
        generations=_generations(db, user),
    )
