"""Maintenance: purge of abandoned uploads and the worker's maintenance sweep."""

import threading
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import update

from app.core.database import utcnow
from app.models.media import Media
from app.services import jobs as job_service
from app.services import media as media_service
from app.services.storage import get_storage
from app.workers import jobs as worker
from tests.test_media_support import create_media, image_bytes, put_chunk, upload_whole


@pytest.fixture
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


def age(db_session, media_id: str, hours: float) -> None:
    """Pretend the media had no activity for ``hours``."""
    db_session.execute(
        update(Media)
        .where(Media.id == uuid.UUID(media_id))
        .values(updated_at=utcnow() - timedelta(hours=hours))
    )
    db_session.commit()


def stored(settings, db_session, media_id: str):
    record = db_session.get(Media, uuid.UUID(media_id))
    return settings.media_storage_path / record.storage_key


def test_retention_default_is_24_hours():
    assert media_service.ABANDONED_UPLOAD_RETENTION == timedelta(hours=24)


def test_purge_deletes_only_idle_pending_uploads_and_their_bytes(
    api, headers, settings, db_session
):
    data = b"\x89PNG\r\n\x1a\n" + b"0" * 100
    old = create_media(api, headers, data)
    put_chunk(api, old["upload"]["url"], data[:50], 0, len(data))
    old_id = old["media"]["id"]
    old_path = stored(settings, db_session, old_id)
    assert old_path.exists()
    recent = create_media(api, headers, data)["media"]["id"]
    never_uploaded = create_media(api, headers, data)["media"]["id"]
    ready = upload_whole(api, headers, image_bytes())["media"]["id"]
    assert worker.run_once(api.app.state.database, settings)[1] == "succeeded"
    age(db_session, old_id, 25)
    age(db_session, never_uploaded, 30)
    age(db_session, recent, 23)
    age(db_session, ready, 48)  # old but not pending: kept

    storage = get_storage(settings)
    assert media_service.purge_abandoned_uploads(db_session, storage) == 2
    db_session.expire_all()
    assert db_session.get(Media, uuid.UUID(old_id)) is None
    assert db_session.get(Media, uuid.UUID(never_uploaded)) is None
    assert db_session.get(Media, uuid.UUID(recent)) is not None
    assert db_session.get(Media, uuid.UUID(ready)).status == "ready"
    assert not old_path.exists() and not old_path.parent.exists()
    assert stored(settings, db_session, ready).exists()
    # The API agrees, and the purge is idempotent.
    assert api.get(f"/api/v1/media/{old_id}", headers=headers).status_code == 404
    assert media_service.purge_abandoned_uploads(db_session, storage) == 0


def test_activity_postpones_the_purge(api, headers, settings, db_session):
    data = b"\x89PNG\r\n\x1a\n" + b"0" * 100
    created = create_media(api, headers, data)
    media_id = created["media"]["id"]
    age(db_session, media_id, 30)
    # A chunk arrives: the upload is active again.
    assert put_chunk(api, created["upload"]["url"], data[:10], 0, len(data)).status_code == 200
    storage = get_storage(settings)
    assert media_service.purge_abandoned_uploads(db_session, storage) == 0
    # A custom retention and clock are honored.
    later = utcnow() + timedelta(hours=2)
    purged = media_service.purge_abandoned_uploads(
        db_session, storage, retention=timedelta(hours=1), now=later
    )
    assert purged == 1


def test_purge_works_in_batches(api, headers, settings, db_session):
    ids = [create_media(api, headers, b"abc")["media"]["id"] for _ in range(5)]
    for media_id in ids:
        age(db_session, media_id, 25)
    storage = get_storage(settings)
    assert media_service.purge_abandoned_uploads(db_session, storage, batch_size=2) == 5
    assert api.get("/api/v1/media", headers=headers).json()["items"] == []


def test_the_purge_is_a_registered_maintenance_task(api, headers, settings, db_session):
    job_service.load_maintenance()
    assert "media.purge_abandoned_uploads" in job_service.maintenance_registry.tasks
    media_id = create_media(api, headers, b"abc")["media"]["id"]
    age(db_session, media_id, 25)
    results = job_service.run_maintenance(api.app.state.database, settings)
    assert results["media.purge_abandoned_uploads"] == 1
    assert api.get(f"/api/v1/media/{media_id}", headers=headers).status_code == 404


def test_a_failing_maintenance_task_does_not_stop_the_others(app, settings):
    tasks = job_service.MaintenanceRegistry()
    calls = []

    def broken(ctx):
        raise RuntimeError("boom")

    def counting(ctx):
        assert ctx.settings is settings and ctx.database is app.state.database
        calls.append(ctx)
        return 3

    tasks.register("broken", broken)
    tasks.register("counting", counting)
    results = job_service.run_maintenance(app.state.database, settings, tasks=tasks)
    assert results == {"broken": None, "counting": 3}
    assert len(calls) == 1


def test_worker_runs_maintenance_at_start_and_every_interval(app, settings):
    clock = [1000.0]
    calls = []
    stop = threading.Event()
    tasks = job_service.MaintenanceRegistry()

    def task(ctx):
        calls.append(clock[0])
        if len(calls) == 3:
            stop.set()
        return 0

    tasks.register("test.sweep", task)
    original = worker.run_once

    def idle(*args, **kwargs):
        clock[0] += 100  # each poll takes 100 s of the fake clock
        return original(*args, **kwargs)

    worker.run_once = idle
    try:
        count = worker.run_worker(
            app.state.database,
            settings,
            poll_interval=0,
            stop=stop,
            maintenance_interval=250,
            maintenance=tasks,
            clock=lambda: clock[0],
        )
    finally:
        worker.run_once = original
    assert count == 0
    assert calls == [1000.0, 1300.0, 1600.0]


def test_worker_maintenance_can_be_disabled(app, settings):
    tasks = job_service.MaintenanceRegistry()
    tasks.register("test.sweep", lambda ctx: pytest.fail("must not run"))
    stop = threading.Event()
    calls = []
    original = worker.run_once

    def once(*args, **kwargs):
        calls.append(1)
        if len(calls) == 3:
            stop.set()
        return None

    worker.run_once = once
    try:
        worker.run_worker(
            app.state.database,
            settings,
            poll_interval=0,
            stop=stop,
            maintenance_interval=0,
            maintenance=tasks,
        )
    finally:
        worker.run_once = original
    assert len(calls) == 3


def test_worker_maintenance_errors_are_logged_not_raised(app, settings, monkeypatch):
    def explode(*args, **kwargs):
        raise RuntimeError("database down")

    monkeypatch.setattr(job_service, "run_maintenance", explode)
    assert worker.run_maintenance(app.state.database, settings) == {}
