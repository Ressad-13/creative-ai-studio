"""Trash purge: projects trashed longer than the retention are deleted for good (PRJ-017)."""

from __future__ import annotations

import uuid
from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app.core.database import utcnow
from app.models.media import Media
from app.models.projects import Project, ProjectOperation, ProjectVersion
from app.services import projects as projects_service


@pytest.fixture
def owner(user_factory):
    return user_factory()


def make_project(db, owner, *, trashed_days_ago: float | None, operations: int = 2) -> uuid.UUID:
    now = utcnow()
    project = Project(owner_id=owner.id, name="P", kind="photo", head_sequence=operations)
    if trashed_days_ago is not None:
        project.deleted_at = now - timedelta(days=trashed_days_ago)
    db.add(project)
    db.flush()
    for sequence in range(1, operations + 1):
        db.add(
            ProjectOperation(
                project_id=project.id,
                sequence=sequence,
                type="test.step",
                parameters={},
                client_operation_id=uuid.uuid4(),
            )
        )
    db.add(ProjectVersion(project_id=project.id, name="v", sequence=operations))
    db.commit()
    return project.id


def count(db, model, project_id) -> int:
    column = model.id if model is Project else model.project_id
    return db.scalar(select(func.count()).select_from(model).where(column == project_id))


def test_default_retention_is_thirty_days():
    assert projects_service.TRASH_RETENTION == timedelta(days=30)


def test_purge_deletes_only_projects_trashed_longer_than_the_retention(
    db_session, owner, user_factory
):
    other_owner = user_factory()
    old = make_project(db_session, owner, trashed_days_ago=31)
    old_other = make_project(db_session, other_owner, trashed_days_ago=90)
    recent = make_project(db_session, owner, trashed_days_ago=29)
    active = make_project(db_session, owner, trashed_days_ago=None)

    assert projects_service.purge_trash(db_session) == 2
    db_session.commit()

    for gone in (old, old_other):
        assert count(db_session, Project, gone) == 0
        assert count(db_session, ProjectOperation, gone) == 0
        assert count(db_session, ProjectVersion, gone) == 0
    for kept in (recent, active):
        assert count(db_session, Project, kept) == 1
        assert count(db_session, ProjectOperation, kept) == 2
        assert count(db_session, ProjectVersion, kept) == 1
    # Nothing left to purge.
    assert projects_service.purge_trash(db_session) == 0


def test_purge_with_a_custom_retention_and_clock(db_session, owner):
    project = make_project(db_session, owner, trashed_days_ago=2)
    assert projects_service.purge_trash(db_session, retention=timedelta(days=3)) == 0
    later = utcnow() + timedelta(days=1, minutes=1)
    assert projects_service.purge_trash(db_session, retention=timedelta(days=3), now=later) == 1
    db_session.commit()
    assert count(db_session, Project, project) == 0


def test_purge_works_in_batches_oldest_first(db_session, owner):
    ids = [make_project(db_session, owner, trashed_days_ago=40 + i, operations=1) for i in range(5)]
    assert projects_service.purge_trash(db_session, batch_size=2) == 2
    db_session.commit()
    remaining = set(db_session.scalars(select(Project.id)))
    assert remaining == set(ids[:3])  # the two oldest trash entries went first
    assert projects_service.purge_trash(db_session, batch_size=2) == 2
    assert projects_service.purge_trash(db_session, batch_size=2) == 1
    db_session.commit()
    assert db_session.scalar(select(func.count()).select_from(Project)) == 0


def test_purge_keeps_attached_media_in_the_library(db_session, owner):
    project_id = make_project(db_session, owner, trashed_days_ago=60)
    media = Media(
        owner_id=owner.id,
        project_id=project_id,
        filename="a.jpg",
        content_type="image/jpeg",
        size_bytes=1,
        checksum_sha256="0" * 64,
        storage_key="test/purge",
    )
    db_session.add(media)
    db_session.commit()
    media_id = media.id

    assert projects_service.purge_trash(db_session) == 1
    db_session.commit()
    db_session.expire_all()
    kept = db_session.get(Media, media_id)
    assert kept is not None and kept.project_id is None


def test_purge_leaves_loaded_objects_consistent(db_session, owner):
    project_id = make_project(db_session, owner, trashed_days_ago=45)
    loaded = db_session.get(Project, project_id)
    assert loaded is not None
    assert projects_service.purge_trash(db_session) == 1
    db_session.commit()  # the purged project is not written back
    assert db_session.get(Project, project_id) is None


def test_purge_through_the_api_view(api, db_session, owner, auth_headers):
    headers = auth_headers(owner)
    project = api.post("/api/v1/projects", json={"name": "A", "kind": "photo"}, headers=headers)
    pid = project.json()["id"]
    assert api.delete(f"/api/v1/projects/{pid}", headers=headers).status_code == 204
    later = utcnow() + projects_service.TRASH_RETENTION + timedelta(seconds=1)
    assert projects_service.purge_trash(db_session, now=later) == 1
    db_session.commit()
    assert api.get(f"/api/v1/projects/{pid}", headers=headers).status_code == 404
    trash = api.get("/api/v1/projects?only_deleted=true", headers=headers).json()
    assert trash["items"] == []


@pytest.mark.parametrize("arguments", [{"retention": timedelta(days=-1)}, {"batch_size": 0}])
def test_purge_rejects_invalid_arguments(db_session, arguments):
    with pytest.raises(ValueError):
        projects_service.purge_trash(db_session, **arguments)


def test_purge_is_run_by_the_worker_maintenance(app, settings, db_session, owner):
    from app.models.projects import Project
    from app.services import jobs as job_service

    job_service.load_maintenance()
    assert "projects.purge_trash" in job_service.maintenance_registry.tasks
    old = make_project(db_session, owner, trashed_days_ago=31)
    recent = make_project(db_session, owner, trashed_days_ago=2)
    kept = make_project(db_session, owner, trashed_days_ago=None)
    db_session.commit()
    results = job_service.run_maintenance(app.state.database, settings)
    assert results["projects.purge_trash"] == 1
    db_session.expire_all()
    assert db_session.get(Project, old) is None
    assert db_session.get(Project, recent) is not None
    assert db_session.get(Project, kept) is not None
