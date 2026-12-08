"""Maintenance: stored objects without a media row are deleted after a safety delay."""

from __future__ import annotations

import os
import time
import uuid
from datetime import timedelta

import pytest

from app.core.database import utcnow
from app.models.media import Media
from app.services import jobs as job_service
from app.services import media as media_service
from app.services.storage import get_storage
from app.workers.jobs import run_once
from tests.test_media_support import create_media, image_bytes, put_chunk, upload_whole

OLD = 25 * 3600  # seconds: older than the 24 h safety delay


@pytest.fixture
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


def write(storage, key: str, data: bytes = b"data", age_seconds: float = OLD) -> None:
    storage.put(key, data)
    moment = time.time() - age_seconds
    os.utime(storage.path_for(key), (moment, moment))


def age_files(settings, prefix_key: str, age_seconds: float = OLD) -> None:
    moment = time.time() - age_seconds
    folder = (settings.media_storage_path / prefix_key).parent
    for path in folder.iterdir():
        os.utime(path, (moment, moment))


def test_safety_delay_default_is_24_hours():
    assert media_service.ORPHAN_SAFETY_DELAY == timedelta(hours=24)


def test_old_orphans_are_deleted_and_media_files_are_kept(api, headers, user, settings, db_session):
    storage = get_storage(settings)
    # A ready media with its original and thumbnail, a partial upload, a failed media.
    ready = upload_whole(api, headers, image_bytes())["media"]["id"]
    assert run_once(api.app.state.database, settings)[1] == "succeeded"
    partial = create_media(api, headers, b"0123456789")
    assert put_chunk(api, partial["upload"]["url"], b"01234", 0, 10).status_code == 200
    failed = upload_whole(api, headers, b"\xff\xd8\xff\xe0" + b"broken" * 10, "image/jpeg")
    assert run_once(api.app.state.database, settings)[1] == "failed"
    kept = [ready, partial["media"]["id"], failed["media"]["id"]]
    kept_keys = []
    for media_id in kept:
        record = db_session.get(Media, uuid.UUID(media_id))
        kept_keys.append(record.storage_key)
        age_files(settings, record.storage_key)
    record = db_session.get(Media, uuid.UUID(ready))
    kept_keys.append(record.thumbnail_key)
    # A stray thumbnail of an existing media (no thumbnail_key) is not an orphan either.
    stray = media_service.thumbnail_storage_key(user.id, uuid.UUID(partial["media"]["id"]))
    write(storage, stray)

    # Orphans: a cancelled generation's file, a deleted media's leftovers, a temporary file.
    gone = [uuid.uuid4() for _ in range(2)]
    orphans = [
        media_service.storage_key(user.id, gone[0]),
        media_service.storage_key(user.id, gone[1]),
        media_service.thumbnail_storage_key(user.id, gone[1]),
        f"media/{user.id.hex}/{gone[1].hex}/thumbnail.jpg.tmp",
    ]
    for key in orphans:
        write(storage, key)
    recent = media_service.storage_key(user.id, uuid.uuid4())
    write(storage, recent, age_seconds=3600)
    # Keys outside the media layout are never touched.
    unknown = ["media/readme", f"media/{user.id.hex}/notes", "other/file"]
    for key in unknown:
        write(storage, key)

    assert media_service.purge_orphaned_objects(db_session, storage) == len(orphans)
    for key in orphans:
        assert not storage.exists(key)
    assert not (settings.media_storage_path / "media" / user.id.hex / gone[0].hex).exists()
    for key in [*kept_keys, stray, recent, *unknown]:
        assert storage.exists(key), key
    for media_id in kept:
        assert api.get(f"/api/v1/media/{media_id}", headers=headers).status_code == 200
    assert api.get(f"/api/v1/media/{ready}/download", headers=headers).status_code == 200
    # Idempotent; a custom delay and clock are honored.
    assert media_service.purge_orphaned_objects(db_session, storage) == 0
    later = utcnow() + timedelta(hours=1)
    assert (
        media_service.purge_orphaned_objects(
            db_session, storage, safety_delay=timedelta(minutes=30), now=later
        )
        == 1
    )
    assert not storage.exists(recent)


def test_orphans_are_purged_in_batches(user, settings, db_session, app):
    storage = get_storage(settings)
    keys = [media_service.storage_key(user.id, uuid.uuid4()) for _ in range(5)]
    for key in keys:
        write(storage, key)
    assert media_service.purge_orphaned_objects(db_session, storage, batch_size=2) == 5
    assert not any(storage.exists(key) for key in keys)


def test_empty_storage_is_fine(settings, db_session, app):
    assert media_service.purge_orphaned_objects(db_session, get_storage(settings)) == 0


def test_the_orphan_purge_is_a_registered_maintenance_task(user, settings, app):
    job_service.load_maintenance()
    assert "media.purge_orphaned_objects" in job_service.maintenance_registry.tasks
    storage = get_storage(settings)
    key = media_service.storage_key(user.id, uuid.uuid4())
    write(storage, key)
    results = job_service.run_maintenance(app.state.database, settings, storage=storage)
    assert results["media.purge_orphaned_objects"] == 1
    assert not storage.exists(key)
