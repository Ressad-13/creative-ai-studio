import io
import time
import uuid

import pytest
from PIL import Image

from app.models.jobs import Job
from app.models.media import Media
from app.services.media import content_disposition, signature_for
from app.workers.jobs import run_once
from tests.test_media_support import (
    create_media,
    image_bytes,
    path_and_query,
    put_chunk,
    query_of,
    upload_whole,
)


@pytest.fixture
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


def test_full_flow_upload_process_thumbnail_download_delete(api, headers, settings, db_session):
    """create -> chunked upload resumed after an interruption -> complete -> worker
    -> thumbnail -> ranged download -> delete removes every file."""
    data = image_bytes((1200, 800), "JPEG", color=(10, 120, 200))
    created = create_media(api, headers, data, "image/jpeg", filename="Été à Paris.jpg")
    media_id = created["media"]["id"]
    total = len(data)
    half = total // 2
    assert put_chunk(api, created["upload"]["url"], data[:half], 0, total).status_code == 200
    # Interruption: the next chunk is sent at a stale offset, then resumed.
    assert put_chunk(api, created["upload"]["url"], data, 0, total).status_code == 409
    resume = api.get(f"/api/v1/media/{media_id}/upload-status", headers=headers).json()
    assert resume["received_bytes"] == half
    assert put_chunk(api, resume["upload"]["url"], data[half:], half, total).status_code == 200

    # Not downloadable and no thumbnail before completion.
    assert api.get(f"/api/v1/media/{media_id}/download", headers=headers).status_code == 409
    response = api.get(f"/api/v1/media/{media_id}/thumbnail", headers=headers)
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "thumbnail_not_ready"

    completed = api.post(f"/api/v1/media/{media_id}/complete", headers=headers).json()
    job_id = completed["job_id"]
    job = api.get(f"/api/v1/jobs/{job_id}", headers=headers).json()
    assert job["status"] == "queued" and job["progress"] == 0

    assert run_once(api.app.state.database, settings) == (uuid.UUID(job_id), "succeeded")
    assert run_once(api.app.state.database, settings) is None

    job = api.get(f"/api/v1/jobs/{job_id}", headers=headers).json()
    assert job["status"] == "succeeded" and job["progress"] == 100 and job["attempts"] == 1
    assert job["result"]["thumbnail"] == "created"
    assert job["error"] is None
    media = api.get(f"/api/v1/media/{media_id}", headers=headers).json()
    assert media["status"] == "ready"
    assert media["thumbnail_available"] is True
    assert (media["width"], media["height"]) == (1200, 800)

    link = api.get(f"/api/v1/media/{media_id}/thumbnail", headers=headers).json()
    assert link["expires_at"]
    response = api.get(path_and_query(link["url"]))
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/jpeg"
    assert response.headers["x-content-type-options"] == "nosniff"
    thumbnail = Image.open(io.BytesIO(response.content))
    assert thumbnail.format == "JPEG" and thumbnail.size == (512, 341)

    link = api.get(f"/api/v1/media/{media_id}/download", headers=headers).json()
    response = api.get(path_and_query(link["url"]))
    assert response.status_code == 200
    assert response.content == data
    assert response.headers["content-length"] == str(total)
    assert response.headers["accept-ranges"] == "bytes"
    response = api.get(path_and_query(link["url"]), headers={"Range": "bytes=10-19"})
    assert response.status_code == 206
    assert response.content == data[10:20]
    assert response.headers["content-range"] == f"bytes 10-19/{total}"

    record = db_session.get(Media, uuid.UUID(media_id))
    files = [
        settings.media_storage_path / record.storage_key,
        settings.media_storage_path / record.thumbnail_key,
    ]
    assert all(path.is_file() for path in files)
    assert api.delete(f"/api/v1/media/{media_id}", headers=headers).status_code == 204
    assert not any(path.exists() for path in files)
    assert api.get(path_and_query(link["url"])).status_code == 404


@pytest.fixture
def ready(api, headers, settings):
    data = bytes(range(256)) * 4
    data = b"\x89PNG\r\n\x1a\n" + data
    completed = upload_whole(api, headers, data, filename='a"b\r\nc;.png')
    return completed["media"]["id"], data


def file_link(api, headers, media_id):
    response = api.get(f"/api/v1/media/{media_id}/download", headers=headers)
    assert response.status_code == 200
    return path_and_query(response.json()["url"])


@pytest.mark.parametrize(
    ("range_header", "start", "end"),
    [
        ("bytes=0-0", 0, 0),
        ("bytes=100-", 100, 1031),
        ("bytes=-24", 1008, 1031),
        ("bytes=1000-5000", 1000, 1031),
    ],
)
def test_range_requests(api, headers, ready, range_header, start, end):
    media_id, data = ready
    response = api.get(file_link(api, headers, media_id), headers={"Range": range_header})
    assert response.status_code == 206
    assert response.content == data[start : end + 1]
    assert response.headers["content-range"] == f"bytes {start}-{end}/{len(data)}"
    assert response.headers["content-length"] == str(end - start + 1)


@pytest.mark.parametrize("range_header", ["bytes=5000-", "bytes=-0", "bytes=10-5"])
def test_unsatisfiable_range_is_416(api, headers, ready, range_header):
    media_id, data = ready
    response = api.get(file_link(api, headers, media_id), headers={"Range": range_header})
    assert response.status_code == 416
    assert response.headers["content-range"] == f"bytes */{len(data)}"


def test_malformed_range_sends_the_whole_file(api, headers, ready):
    media_id, data = ready
    response = api.get(file_link(api, headers, media_id), headers={"Range": "bytes=0-1,5-6"})
    assert response.status_code == 200
    assert response.content == data


def test_download_headers_are_safe(api, headers, ready):
    media_id, _ = ready
    response = api.get(file_link(api, headers, media_id))
    assert response.headers["content-type"] == "image/png"
    assert response.headers["x-content-type-options"] == "nosniff"
    disposition = response.headers["content-disposition"]
    assert disposition.startswith('attachment; filename="a_bc_.png"')
    assert "\r" not in disposition and "\n" not in disposition
    assert "filename*=UTF-8''a%22bc%3B.png" in disposition


def test_content_disposition_encodes_unicode():
    value = content_disposition("Été 2026.jpg")
    assert (
        value == "attachment; filename=\"Ete 2026.jpg\"; filename*=UTF-8''%C3%89t%C3%A9%202026.jpg"
    )


def test_download_links_require_the_owner(api, headers, ready, user_factory, auth_headers):
    media_id, _ = ready
    other = auth_headers(user_factory())
    for path in ("download", "thumbnail"):
        assert api.get(f"/api/v1/media/{media_id}/{path}").status_code == 401
        assert api.get(f"/api/v1/media/{media_id}/{path}", headers=other).status_code == 404


def test_signed_file_url_is_checked(api, headers, ready):
    media_id, _ = ready
    params = query_of(file_link(api, headers, media_id))
    secret = api.app.state.secret_key.get_secret_value()
    past = int(time.time()) - 1
    bad = [
        {"expires": params["expires"], "signature": "0" * 64},
        {
            "expires": str(past),
            "signature": signature_for(secret, "GET", "file", uuid.UUID(media_id), past),
        },
        # A thumbnail or upload signature does not open the original file.
        {
            "expires": params["expires"],
            "signature": signature_for(
                secret, "GET", "thumbnail", uuid.UUID(media_id), int(params["expires"])
            ),
        },
        {
            "expires": params["expires"],
            "signature": signature_for(
                secret, "PUT", "content", uuid.UUID(media_id), int(params["expires"])
            ),
        },
    ]
    for query in bad:
        response = api.get(f"/api/v1/media/{media_id}/file", params=query)
        assert response.status_code == 403
        assert response.json()["error"]["code"] == "invalid_signature"
    response = api.get(f"/api/v1/media/{media_id}/thumbnail/file", params=params)
    assert response.status_code == 403


def test_thumbnail_file_before_processing_is_404(api, headers, ready):
    media_id, _ = ready
    secret = api.app.state.secret_key.get_secret_value()
    expires = int(time.time()) + 60
    signature = signature_for(secret, "GET", "thumbnail", uuid.UUID(media_id), expires)
    response = api.get(
        f"/api/v1/media/{media_id}/thumbnail/file",
        params={"expires": expires, "signature": signature},
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "thumbnail_not_ready"


def test_video_is_ready_without_thumbnail(api, headers, settings, db_session):
    data = b"\x00\x00\x00\x20ftypisom\x00\x00\x02\x00isomiso2avc1mp41" + b"\x00" * 64
    completed = upload_whole(api, headers, data, "video/mp4", filename="clip.mp4")
    media_id = completed["media"]["id"]
    assert run_once(api.app.state.database, settings)[1] == "succeeded"
    job = db_session.get(Job, uuid.UUID(completed["job_id"]))
    assert job.result == {"thumbnail": "unsupported_type"}
    media = api.get(f"/api/v1/media/{media_id}", headers=headers).json()
    assert media["status"] == "ready" and media["thumbnail_available"] is False
    response = api.get(f"/api/v1/media/{media_id}/thumbnail", headers=headers)
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "thumbnail_not_ready"
    # The original is downloadable.
    response = api.get(file_link(api, headers, media_id))
    assert response.status_code == 200 and response.content == data
    assert response.headers["content-type"] == "video/mp4"


def test_failed_media_cannot_be_downloaded(api, headers):
    created = create_media(api, headers, b"abc", "image/png")
    api.put(path_and_query(created["upload"]["url"]), content=b"abc")
    media_id = created["media"]["id"]
    assert api.post(f"/api/v1/media/{media_id}/complete", headers=headers).status_code == 422
    response = api.get(f"/api/v1/media/{media_id}/download", headers=headers)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "media_not_ready"
