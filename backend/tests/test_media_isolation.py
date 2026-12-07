"""Data isolation of media and jobs: another user's resources are invisible (404).

Covers every bearer route, the list filters (project_id, status, cursor), the
signed URLs re-pointed at another media, and the media error lookup.
"""

import uuid
from urllib.parse import urlsplit

import pytest

from app.models.media import Media
from app.services import jobs as job_service
from app.workers.jobs import run_once
from tests.test_media_support import (
    create_media,
    image_bytes,
    path_and_query,
    put_chunk,
    query_of,
    sha256,
    upload_whole,
)


@pytest.fixture
def alice(user_factory):
    return user_factory("alice@example.com")


@pytest.fixture
def bob(user_factory):
    return user_factory("bob@example.com")


@pytest.fixture
def alice_headers(alice, auth_headers):
    return auth_headers(alice)


@pytest.fixture
def bob_headers(bob, auth_headers):
    return auth_headers(bob)


def project_of(api, headers) -> str:
    response = api.post("/api/v1/projects", json={"name": "P", "kind": "photo"}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()["id"]


@pytest.fixture
def alice_media(api, alice_headers, settings):
    """Alice's media in every state: ready (with thumbnail), pending, failed."""
    project_id = project_of(api, alice_headers)
    ready = upload_whole(api, alice_headers, image_bytes(), project_id=project_id)
    assert run_once(api.app.state.database, settings)[1] == "succeeded"
    pending = create_media(api, alice_headers, b"\x89PNG\r\n\x1a\n0123", project_id=project_id)
    bad = upload_whole(api, alice_headers, image_bytes(), checksum_sha256=sha256(b"other"))
    assert run_once(api.app.state.database, settings)[1] == "failed"
    return {
        "project_id": project_id,
        "ready": ready["media"]["id"],
        "ready_job": ready["job_id"],
        "pending": pending["media"]["id"],
        "pending_upload_url": pending["upload"]["url"],
        "failed": bad["media"]["id"],
        "failed_job": bad["job_id"],
    }


def test_bob_cannot_reach_alices_media_through_any_bearer_route(
    api, alice_headers, bob_headers, alice_media
):
    for key in ("ready", "pending", "failed"):
        media_id = alice_media[key]
        requests = [
            ("GET", f"/api/v1/media/{media_id}"),
            ("GET", f"/api/v1/media/{media_id}/upload-status"),
            ("POST", f"/api/v1/media/{media_id}/complete"),
            ("GET", f"/api/v1/media/{media_id}/download"),
            ("GET", f"/api/v1/media/{media_id}/thumbnail"),
            ("DELETE", f"/api/v1/media/{media_id}"),
        ]
        for method, path in requests:
            response = api.request(method, path, headers=bob_headers)
            assert response.status_code == 404, (method, path, response.text)
            # Same answer as a media that does not exist: nothing reveals existence.
            assert response.json()["error"]["code"] == "not_found", (method, path)
    # Nothing changed for Alice.
    ready = api.get(f"/api/v1/media/{alice_media['ready']}", headers=alice_headers).json()
    assert ready["status"] == "ready" and ready["version"] == 3
    status = api.get(
        f"/api/v1/media/{alice_media['pending']}/upload-status", headers=alice_headers
    ).json()
    assert status["upload"] is not None


def test_bob_cannot_reach_alices_jobs(api, alice_headers, bob_headers, alice_media, alice):
    for job_id in (alice_media["ready_job"], alice_media["failed_job"]):
        assert api.get(f"/api/v1/jobs/{job_id}", headers=bob_headers).status_code == 404
        assert api.post(f"/api/v1/jobs/{job_id}/cancel", headers=bob_headers).status_code == 404
    with api.app.state.database.sessions() as db:
        job = job_service.enqueue(db, owner_id=alice.id, type="test.job")
        db.commit()
        job_id = job.id
    response = api.post(f"/api/v1/jobs/{job_id}/cancel", headers=bob_headers)
    assert response.status_code == 404
    job = api.get(f"/api/v1/jobs/{job_id}", headers=alice_headers).json()
    assert job["status"] == "queued"


def test_bob_lists_only_his_media_whatever_the_filters(
    api, bob_headers, alice_headers, alice_media
):
    mine = create_media(api, bob_headers, b"abc")["media"]["id"]
    project_id = alice_media["project_id"]
    queries = [
        {},
        {"status": "pending_upload"},
        {"status": "ready"},
        {"status": "failed"},
        {"project_id": project_id},
        {"project_id": project_id, "status": "ready"},
        {"limit": 1},
    ]
    for params in queries:
        response = api.get("/api/v1/media", params=params, headers=bob_headers)
        assert response.status_code == 200, params
        ids = {m["id"] for m in response.json()["items"]}
        assert ids <= {mine}, params
    # A cursor made from Alice's listing gives Bob nothing of hers.
    alice_page = api.get("/api/v1/media", params={"limit": 1}, headers=alice_headers).json()
    response = api.get(
        "/api/v1/media", params={"cursor": alice_page["next_cursor"]}, headers=bob_headers
    )
    assert all(m["id"] == mine for m in response.json()["items"])
    # Bob cannot attach a media to Alice's project.
    body = {
        "filename": "x.png",
        "content_type": "image/png",
        "size_bytes": 3,
        "checksum_sha256": "0" * 64,
        "project_id": project_id,
    }
    response = api.post("/api/v1/media", json=body, headers=bob_headers)
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "project_not_found"


def repoint(url: str, media_id: str) -> str:
    """The same signed query on another media's path."""
    parts = urlsplit(url)
    segments = parts.path.split("/")
    segments[4] = media_id  # /api/v1/media/<id>/...
    return f"{'/'.join(segments)}?{parts.query}"


def test_signed_urls_cannot_be_repointed_at_another_media(
    api, alice_headers, bob_headers, alice_media, settings, db_session
):
    bob_data = b"\x89PNG\r\n\x1a\n" + b"b" * 20
    bob_media = create_media(api, bob_headers, bob_data)
    bob_id = bob_media["media"]["id"]

    # Bob's upload URL re-pointed at Alice's pending media: refused, nothing written.
    response = api.put(repoint(bob_media["upload"]["url"], alice_media["pending"]), content=b"x")
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "invalid_signature"
    record = db_session.get(Media, uuid.UUID(alice_media["pending"]))
    assert not (settings.media_storage_path / record.storage_key).exists()
    # Alice's upload URL re-pointed at Bob's media: refused too.
    # (Her genuine URL still works for her own media.)
    response = put_chunk(api, alice_media["pending_upload_url"], b"\x89", 0, 12)
    assert response.status_code == 200, response.text
    response = api.put(repoint(alice_media["pending_upload_url"], bob_id), content=bob_data)
    assert response.status_code == 403

    # Download and thumbnail URLs of Alice's media, re-pointed at Bob's media.
    file_url = api.get(
        f"/api/v1/media/{alice_media['ready']}/download", headers=alice_headers
    ).json()["url"]
    thumb_url = api.get(
        f"/api/v1/media/{alice_media['ready']}/thumbnail", headers=alice_headers
    ).json()["url"]
    assert api.get(path_and_query(file_url)).status_code == 200
    assert api.get(path_and_query(thumb_url)).status_code == 200
    for url in (file_url, thumb_url):
        response = api.get(repoint(url, bob_id))
        assert response.status_code == 403, url
        assert response.json()["error"]["code"] == "invalid_signature"
    # A signature for one resource never opens another (thumbnail -> file, file -> upload).
    thumb_query = query_of(thumb_url)
    response = api.get(f"/api/v1/media/{alice_media['ready']}/file", params=thumb_query)
    assert response.status_code == 403
    response = api.put(
        f"/api/v1/media/{alice_media['pending']}/content", params=query_of(file_url), content=b"x"
    )
    assert response.status_code == 403


def test_media_errors_come_only_from_the_owners_jobs(api, alice, bob_headers, settings):
    """A failed job of another owner pointing at Bob's media never becomes its error."""
    bad = upload_whole(api, bob_headers, image_bytes(), checksum_sha256=sha256(b"x"))
    media_id = bad["media"]["id"]
    assert run_once(api.app.state.database, settings)[1] == "failed"
    with api.app.state.database.sessions() as db:
        job_service.record_failure(
            db,
            owner_id=alice.id,
            type="media.thumbnail",
            resource_id=uuid.UUID(media_id),
            error={"code": "planted", "message": "Not Bob's."},
        )
        db.commit()
    media = api.get(f"/api/v1/media/{media_id}", headers=bob_headers).json()
    assert media["error"]["code"] == "checksum_mismatch"
    listed = api.get("/api/v1/media", headers=bob_headers).json()["items"]
    assert [m["error"]["code"] for m in listed] == ["checksum_mismatch"]


def test_the_processing_job_never_touches_another_owners_media(
    api, alice, bob, bob_headers, settings
):
    """A job whose payload names another owner's media fails without touching it."""
    bob_media = upload_whole(api, bob_headers, image_bytes())
    assert run_once(api.app.state.database, settings)[1] == "succeeded"
    with api.app.state.database.sessions() as db:
        job = job_service.enqueue(
            db,
            owner_id=alice.id,
            type="media.thumbnail",
            payload={"media_id": bob_media["media"]["id"]},
        )
        db.commit()
        job_id = job.id
    assert run_once(api.app.state.database, settings) == (job_id, "failed")
    media = api.get(f"/api/v1/media/{bob_media['media']['id']}", headers=bob_headers).json()
    assert media["status"] == "ready" and media["error"] is None
