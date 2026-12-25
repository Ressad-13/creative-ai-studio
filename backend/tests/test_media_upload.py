import asyncio
import os
import time
import uuid
from urllib.parse import urlsplit

import pytest

from app.models.jobs import Job
from app.models.media import Media
from app.services.media import signature_for, signed_url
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
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


def secret(api) -> str:
    return api.app.state.secret_key.get_secret_value()


def status_of(api, headers, media_id):
    response = api.get(f"/api/v1/media/{media_id}/upload-status", headers=headers)
    assert response.status_code == 200
    return response.json()


def test_chunked_upload_with_resume_then_complete(api, headers, db_session, settings):
    data = image_bytes((300, 200), "JPEG")
    created = create_media(api, headers, data, "image/jpeg", filename="holiday.jpg")
    media_id = created["media"]["id"]
    url = created["upload"]["url"]
    total = len(data)
    a, b = total // 3, 2 * total // 3

    response = put_chunk(api, url, data[:a], 0, total)
    assert response.status_code == 200
    assert response.json() == {"received_bytes": a}

    # Simulated interruption: the client lost track and resends from 0.
    response = put_chunk(api, url, data[:b], 0, total)
    assert response.status_code == 409
    error = response.json()["error"]
    assert error["code"] == "offset_mismatch"
    assert error["received_bytes"] == a

    # It asks where to resume, with a fresh upload URL.
    resumed = status_of(api, headers, media_id)
    assert resumed["received_bytes"] == a and resumed["size_bytes"] == total
    assert resumed["upload"]["method"] == "PUT"
    url = resumed["upload"]["url"]
    assert put_chunk(api, url, data[a:b], a, total).json() == {"received_bytes": b}
    assert put_chunk(api, url, data[b:], b, total).json() == {"received_bytes": total}

    response = api.post(f"/api/v1/media/{media_id}/complete", headers=headers)
    assert response.status_code == 202
    completed = response.json()
    assert completed["media"]["status"] == "processing"
    assert completed["media"]["received_bytes"] == total
    assert completed["media"]["version"] == 2
    job = db_session.get(Job, uuid.UUID(completed["job_id"]))
    assert job.type == "media.thumbnail" and job.status == "queued"
    assert job.resource_id == uuid.UUID(media_id)
    stored = settings.media_storage_path / db_session.get(Media, uuid.UUID(media_id)).storage_key
    assert stored.read_bytes() == data
    assert status_of(api, headers, media_id)["upload"] is None


def test_whole_file_put_without_content_range(api, headers):
    data = image_bytes()
    created = create_media(api, headers, data)
    response = api.put(path_and_query(created["upload"]["url"]), content=data)
    assert response.status_code == 200
    assert response.json() == {"received_bytes": len(data)}


def test_body_is_streamed_from_an_iterator(api, headers):
    data = image_bytes((400, 400))

    def body():
        for index in range(0, len(data), 1000):
            yield data[index : index + 1000]

    created = create_media(api, headers, data)
    response = api.put(path_and_query(created["upload"]["url"]), content=body())
    assert response.status_code == 200
    assert response.json() == {"received_bytes": len(data)}


def test_interrupted_request_keeps_the_received_bytes(api, headers, db_session):
    """A real disconnection in the middle of the body (raw ASGI messages)."""
    data = b"\x89PNG\r\n\x1a\n" + os.urandom(5000)
    created = create_media(api, headers, data)
    media_id = created["media"]["id"]
    url = urlsplit(created["upload"]["url"])
    first = data[:700]
    messages = [
        {"type": "http.request", "body": first[:300], "more_body": True},
        {"type": "http.request", "body": first[300:], "more_body": True},
        {"type": "http.disconnect"},
    ]
    sent = []

    async def receive():
        if messages:
            return messages.pop(0)
        await asyncio.sleep(3600)

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "PUT",
        "scheme": "http",
        "path": url.path,
        "raw_path": url.path.encode(),
        "query_string": url.query.encode(),
        "root_path": "",
        "headers": [
            (b"host", b"testserver"),
            (b"content-range", f"bytes 0-{len(data) - 1}/{len(data)}".encode()),
        ],
        "client": ("127.0.0.1", 50000),
        "server": ("testserver", 80),
    }
    asyncio.run(api.app(scope, receive, send))

    resumed = status_of(api, headers, media_id)
    assert resumed["received_bytes"] == 700
    response = put_chunk(api, resumed["upload"]["url"], data[700:], 700, len(data))
    assert response.json() == {"received_bytes": len(data)}
    response = api.post(f"/api/v1/media/{media_id}/complete", headers=headers)
    assert response.status_code == 202


def test_upload_status_errors(api, headers, user_factory, auth_headers):
    media_id = create_media(api, headers, b"abc")["media"]["id"]
    assert api.get(f"/api/v1/media/{media_id}/upload-status").status_code == 401
    other = auth_headers(user_factory())
    response = api.get(f"/api/v1/media/{media_id}/upload-status", headers=other)
    assert response.status_code == 404


def test_bytes_beyond_the_declared_size_are_413(api, headers):
    data = image_bytes()
    created = create_media(api, headers, data)
    url = created["upload"]["url"]
    response = api.put(path_and_query(url), content=data + b"extra")
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "file_too_large"
    # Content-Range beyond the size.
    response = api.put(
        path_and_query(url),
        content=b"x",
        headers={"Content-Range": f"bytes 0-{len(data)}/{len(data) + 1}"},
    )
    assert response.status_code == 413


def test_streamed_body_longer_than_the_size_is_413_and_nothing_extra_is_stored(
    api, headers, db_session, settings
):
    data = b"\x89PNG\r\n\x1a\n" + b"0" * 100

    def body():
        yield data
        yield b"too much"

    created = create_media(api, headers, data)
    response = api.put(path_and_query(created["upload"]["url"]), content=body())
    assert response.status_code == 413
    record = db_session.get(Media, uuid.UUID(created["media"]["id"]))
    path = settings.media_storage_path / record.storage_key
    assert path.read_bytes() == data
    assert response.json()["error"]["received_bytes"] == len(data)


def test_body_longer_than_its_content_range_is_400(api, headers):
    created = create_media(api, headers, b"0123456789")

    def body():
        yield b"01234"
        yield b"56"

    response = api.put(
        path_and_query(created["upload"]["url"]),
        content=body(),
        headers={"Content-Range": "bytes 0-4/10"},
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_content_range"
    assert response.json()["error"]["received_bytes"] == 5


@pytest.mark.parametrize(
    "content_range", ["bytes=0-4/10", "bytes 5-2/10", "items 0-1/10", "bytes 0-1/9"]
)
def test_malformed_content_range_is_400(api, headers, content_range):
    created = create_media(api, headers, b"0123456789")
    response = api.put(
        path_and_query(created["upload"]["url"]),
        content=b"01",
        headers={"Content-Range": content_range},
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_content_range"


def test_chunk_at_a_wrong_offset_is_409(api, headers):
    created = create_media(api, headers, b"0123456789")
    response = put_chunk(api, created["upload"]["url"], b"56789", 5, 10)
    assert response.status_code == 409
    assert response.json()["error"] == {
        "code": "offset_mismatch",
        "message": "Le morceau ne commence pas à la taille déjà reçue.",
        "received_bytes": 0,
    }


def test_signed_upload_url_needs_a_valid_unexpired_signature(api, headers):
    created = create_media(api, headers, b"0123456789")
    media_id = uuid.UUID(created["media"]["id"])
    params = query_of(created["upload"]["url"])
    path = f"/api/v1/media/{media_id}/content"

    def put(query):
        return api.put(path, params=query, content=b"0123456789")

    tampered = params["signature"][:-1] + ("0" if params["signature"][-1] != "0" else "1")
    cases = [
        {"expires": params["expires"], "signature": tampered},
        {"expires": str(int(params["expires"]) + 1), "signature": params["signature"]},
        {"expires": "soon", "signature": params["signature"]},
        {"expires": params["expires"], "signature": ""},
    ]
    # Expired, although correctly signed.
    past = int(time.time()) - 10
    cases.append(
        {
            "expires": str(past),
            "signature": signature_for(secret(api), "PUT", "content", media_id, past),
        }
    )
    # Signed for another media, and a download signature reused for an upload.
    other = uuid.uuid4()
    cases.append(
        {
            "expires": params["expires"],
            "signature": signature_for(
                secret(api), "PUT", "content", other, int(params["expires"])
            ),
        }
    )
    file_url = signed_url(secret(api), "http://x", "file", media_id, 600)
    cases.append(query_of(file_url.url))
    for query in cases:
        response = put(query)
        assert response.status_code == 403, query
        assert response.json()["error"]["code"] == "invalid_signature"
    # Missing parameters are a validation error.
    assert api.put(path, content=b"x").status_code == 422
    # The genuine URL works, without any bearer token.
    assert put(params).status_code == 200


def test_upload_to_an_unknown_media_is_404(api):
    media_id = uuid.uuid4()
    link = signed_url(secret(api), "http://x", "content", media_id, 600)
    assert api.put(path_and_query(link.url), content=b"x").status_code == 404


def test_upload_after_completion_is_409(api, headers):
    data = image_bytes()
    created = create_media(api, headers, data)
    url = created["upload"]["url"]
    api.put(path_and_query(url), content=data)
    api.post(f"/api/v1/media/{created['media']['id']}/complete", headers=headers)
    response = api.put(path_and_query(url), content=data)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "upload_closed"


def test_complete_requires_every_byte(api, headers):
    created = create_media(api, headers, b"0123456789")
    put_chunk(api, created["upload"]["url"], b"0123", 0, 10)
    response = api.post(f"/api/v1/media/{created['media']['id']}/complete", headers=headers)
    assert response.status_code == 409
    error = response.json()["error"]
    assert error["code"] == "upload_incomplete"
    assert error["received_bytes"] == 4 and error["size_bytes"] == 10


def test_checksum_mismatch_is_detected_by_the_job_which_fails_the_media(
    api, headers, db_session, settings
):
    """POST /complete stays bounded (202); the job verifies the SHA-256 (MED-017)."""
    data = image_bytes()
    created = create_media(api, headers, data, checksum_sha256=sha256(b"something else"))
    api.put(path_and_query(created["upload"]["url"]), content=data)
    media_id = created["media"]["id"]
    response = api.post(f"/api/v1/media/{media_id}/complete", headers=headers)
    assert response.status_code == 202
    assert response.json()["media"]["status"] == "processing"
    job_id = response.json()["job_id"]

    assert run_once(api.app.state.database, settings) == (uuid.UUID(job_id), "failed")
    error = {
        "code": "checksum_mismatch",
        "message": "Le fichier ne correspond pas à sa somme SHA-256.",
    }
    job = api.get(f"/api/v1/jobs/{job_id}", headers=headers).json()
    assert job["status"] == "failed" and job["error"] == error and job["attempts"] == 1
    media = api.get(f"/api/v1/media/{media_id}", headers=headers).json()
    assert media["status"] == "failed" and media["error"] == error
    assert media["received_bytes"] == 0 and media["thumbnail_available"] is False
    listed = api.get("/api/v1/media", params={"status": "failed"}, headers=headers).json()
    assert [item["error"] for item in listed["items"]] == [error]
    record = db_session.get(Media, uuid.UUID(media_id))
    assert not (settings.media_storage_path / record.storage_key).exists()
    response = api.post(f"/api/v1/media/{media_id}/complete", headers=headers)
    assert response.status_code == 409
    assert api.get(f"/api/v1/media/{media_id}/download", headers=headers).status_code == 409


def test_complete_reads_only_the_file_header(api, headers, monkeypatch):
    """The request never hashes the file: only SNIFF_BYTES are read from storage."""
    from app.services import media as media_service
    from app.services.storage import LocalStorage

    data = image_bytes((400, 400))
    created = create_media(api, headers, data)
    api.put(path_and_query(created["upload"]["url"]), content=data)
    reads = []
    original = LocalStorage.read_range

    def spy(self, key, start=0, length=None):
        reads.append(length)
        return original(self, key, start, length)

    monkeypatch.setattr(LocalStorage, "read_range", spy)
    response = api.post(f"/api/v1/media/{created['media']['id']}/complete", headers=headers)
    assert response.status_code == 202
    assert reads == [media_service.SNIFF_BYTES]


def test_checksum_progress_and_cancellation_while_hashing(
    api, headers, db_session, settings, monkeypatch
):
    """Hashing reports progress below VERIFIED_PROGRESS and stops once cancelled."""
    from app.services import media as media_service
    from app.services.jobs import JobContext

    monkeypatch.setattr(media_service, "HASH_PROGRESS_BYTES", 1)
    data = b"\x89PNG\r\n\x1a\n" + os.urandom(600_000)  # several storage read blocks
    completed = upload_whole(api, headers, data)
    job_id = uuid.UUID(completed["job_id"])
    seen = []
    real_progress = JobContext.progress

    def progress(self, value):
        seen.append(value)
        if len(seen) == 1:
            job = db_session.get(Job, job_id)
            db_session.refresh(job)
            job.status = "cancelled"
            db_session.commit()
        return real_progress(self, value)

    monkeypatch.setattr(JobContext, "progress", progress)
    assert run_once(api.app.state.database, settings) == (job_id, "cancelled")
    assert len(seen) == 1 and seen[0] < media_service.VERIFIED_PROGRESS


@pytest.mark.parametrize(
    ("data", "declared"),
    [
        (b"<html><script>alert(1)</script></html>", "image/png"),
        (b"MZ\x90\x00 fake executable", "video/mp4"),
        (image_bytes(fmt="PNG"), "image/jpeg"),
        (image_bytes(fmt="JPEG"), "audio/mpeg"),
        (b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2", "image/heic"),
    ],
)
def test_content_not_matching_the_declared_type_is_422(
    api, headers, db_session, settings, data, declared
):
    created = create_media(api, headers, data, declared)
    api.put(path_and_query(created["upload"]["url"]), content=data)
    media_id = created["media"]["id"]
    response = api.post(f"/api/v1/media/{media_id}/complete", headers=headers)
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "content_type_mismatch"
    record = db_session.get(Media, uuid.UUID(media_id))
    assert record.status == "failed"
    assert not (settings.media_storage_path / record.storage_key).exists()
    # The failure stays readable on the media and on the (never run) job.
    expected = {"code": "content_type_mismatch", "message": error["message"]}
    assert api.get(f"/api/v1/media/{media_id}", headers=headers).json()["error"] == expected
    job = api.get(f"/api/v1/jobs/{error['job_id']}", headers=headers).json()
    assert job["status"] == "failed" and job["error"] == expected and job["attempts"] == 0
    assert run_once(api.app.state.database, settings) is None


def test_complete_errors(api, headers, user_factory, auth_headers):
    media_id = create_media(api, headers, b"abc")["media"]["id"]
    assert api.post(f"/api/v1/media/{media_id}/complete").status_code == 401
    other = auth_headers(user_factory())
    assert api.post(f"/api/v1/media/{media_id}/complete", headers=other).status_code == 404
    assert api.post(f"/api/v1/media/{uuid.uuid4()}/complete", headers=headers).status_code == 404
