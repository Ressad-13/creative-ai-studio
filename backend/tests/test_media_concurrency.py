"""The processing job never overwrites a concurrent change of its media.

The worker applies its final changes to the media reloaded under a row lock
(app/services/previews.py ``_lock_for_update``): a PATCH /metadata, a deletion
or a cancellation that happened during processing is kept, and two states of a
media never share a version. Runs on SQLite and, with TEST_POSTGRES_URL, on
PostgreSQL (where the row locks are real).
"""

from __future__ import annotations

import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest

from app.models.jobs import Job
from app.models.media import Media
from app.services import media as media_service
from app.services import previews
from app.workers.jobs import run_once
from tests.test_media_support import image_bytes, upload_whole

MP4 = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2" + bytes(64)


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


def metadata_url(media_id: str) -> str:
    return f"/api/v1/media/{media_id}/metadata"


def stored_media(db_session, media_id: str) -> Media | None:
    db_session.expire_all()
    return db_session.get(Media, uuid.UUID(media_id))


def test_metadata_reported_during_processing_gets_its_own_version(
    api, headers, settings, db_session, monkeypatch
):
    completed = upload_whole(api, headers, MP4, "video/mp4", filename="clip.mp4")
    media_id = completed["media"]["id"]
    assert completed["media"]["version"] == 2
    patched = {}
    original = media_service.verify_checksum

    def verify_then_patch(ctx, media):
        original(ctx, media)
        # The client reports what it decoded while the job holds an old copy (version 2).
        response = api.patch(
            metadata_url(media_id),
            json={"duration_ms": 4321, "width": 1920, "height": 1080},
            headers=headers,
        )
        assert response.status_code == 200, response.text
        patched.update(response.json())

    monkeypatch.setattr(media_service, "verify_checksum", verify_then_patch)
    assert run_once(api.app.state.database, settings)[1] == "succeeded"

    assert patched["version"] == 3 and patched["status"] == "processing"
    media = stored_media(db_session, media_id)
    # The worker bumped the version from the committed state, not from its copy.
    assert media.version == 4
    assert media.status == "ready"
    assert (media.duration_ms, media.width, media.height) == (4321, 1920, 1080)
    body = api.get(f"/api/v1/media/{media_id}", headers=headers).json()
    assert body["version"] == 4 and body["metadata_source"] == "client"


def test_deletion_during_thumbnail_leaves_no_file(api, headers, settings, db_session, monkeypatch):
    completed = upload_whole(api, headers, image_bytes())
    media_id = completed["media"]["id"]
    record = stored_media(db_session, media_id)
    folder = settings.media_storage_path / record.storage_key
    thumbnail = settings.media_storage_path / media_service.thumbnail_storage_key(
        record.owner_id, record.id
    )
    original = previews.make_thumbnail

    def thumbnail_then_delete(source):
        result = original(source)
        assert api.delete(f"/api/v1/media/{media_id}", headers=headers).status_code == 204
        return result

    monkeypatch.setattr(previews, "make_thumbnail", thumbnail_then_delete)
    assert run_once(api.app.state.database, settings)[1] == "cancelled"

    assert stored_media(db_session, media_id) is None
    # The thumbnail written after the deletion was discarded with its folder.
    assert not thumbnail.exists() and not folder.parent.exists()
    assert db_session.get(Job, uuid.UUID(completed["job_id"])).status == "cancelled"


def test_cancellation_during_thumbnail_keeps_the_cancel_state(
    api, headers, settings, db_session, monkeypatch
):
    completed = upload_whole(api, headers, image_bytes())
    media_id = completed["media"]["id"]
    original = previews.make_thumbnail

    def thumbnail_then_cancel(source):
        result = original(source)
        response = api.post(f"/api/v1/jobs/{completed['job_id']}/cancel", headers=headers)
        assert response.status_code == 200, response.text
        return result

    monkeypatch.setattr(previews, "make_thumbnail", thumbnail_then_cancel)
    assert run_once(api.app.state.database, settings)[1] == "cancelled"

    media = stored_media(db_session, media_id)
    # Verified before the cancellation: ready without thumbnail, one version bump.
    assert media.status == "ready" and media.thumbnail_key is None
    assert media.version == 3
    thumbnail = settings.media_storage_path / media_service.thumbnail_storage_key(
        media.owner_id, media.id
    )
    assert not thumbnail.exists()
    assert (settings.media_storage_path / media.storage_key).is_file()


def test_concurrent_reports_and_worker_never_share_a_version(api, headers, settings, db_session):
    completed = upload_whole(api, headers, MP4, "video/mp4", filename="clip.mp4")
    media_id = completed["media"]["id"]
    reporters = 6
    barrier = threading.Barrier(reporters + 1)

    def task(index: int):
        barrier.wait(timeout=10)
        if index == 0:
            return run_once(api.app.state.database, settings)
        return api.patch(
            metadata_url(media_id), json={"duration_ms": 1000 + index}, headers=headers
        )

    with ThreadPoolExecutor(max_workers=reporters + 1) as pool:
        results = list(pool.map(task, range(reporters + 1)))

    assert results[0][1] == "succeeded"
    responses = results[1:]
    assert all(r.status_code == 200 for r in responses), [r.text for r in responses]
    media = stored_media(db_session, media_id)
    # Every change got its own version: 2 after completion, one per report, one
    # for the worker; none lost (a lost increment means two states shared one).
    assert media.version == 2 + reporters + 1
    assert media.status == "ready"
    assert media.duration_ms in {1000 + index for index in range(1, reporters + 1)}
