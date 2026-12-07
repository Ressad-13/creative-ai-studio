"""Chunk size setting, ?status= filter and resuming an upload after a page reload."""

import os
import uuid

import pytest

from app.models.media import Media
from app.workers.jobs import run_once
from tests.test_media_support import (
    create_media,
    image_bytes,
    path_and_query,
    put_chunk,
    upload_whole,
)

SMALL_CHUNK = 256 * 1024  # the smallest chunk size the setting accepts


@pytest.fixture
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


@pytest.fixture
def small_chunks(settings):
    settings.media_upload_chunk_bytes = SMALL_CHUNK
    return SMALL_CHUNK


def png_of(size: int) -> bytes:
    return b"\x89PNG\r\n\x1a\n" + os.urandom(size - 8)


# --- Chunk size (settings.media_upload_chunk_bytes) ----------------------------------


def test_upload_target_chunk_size_follows_the_setting(api, headers, settings, small_chunks):
    created = create_media(api, headers, b"abc")
    assert created["upload"]["chunk_size"] == SMALL_CHUNK
    status = api.get(f"/api/v1/media/{created['media']['id']}/upload-status", headers=headers)
    assert status.json()["upload"]["chunk_size"] == SMALL_CHUNK


def test_default_chunk_size_is_the_default_setting(api, headers, settings):
    assert create_media(api, headers, b"abc")["upload"]["chunk_size"] == 8 * 1024 * 1024


def test_content_range_larger_than_the_chunk_size_is_413(
    api, headers, db_session, settings, small_chunks
):
    data = png_of(SMALL_CHUNK + 1000)
    created = create_media(api, headers, data)
    response = put_chunk(api, created["upload"]["url"], data[: SMALL_CHUNK + 1], 0, len(data))
    assert response.status_code == 413
    error = response.json()["error"]
    assert error["code"] == "chunk_too_large"
    assert error["chunk_size"] == SMALL_CHUNK and error["received_bytes"] == 0
    record = db_session.get(Media, uuid.UUID(created["media"]["id"]))
    assert not (settings.media_storage_path / record.storage_key).exists()


def test_whole_file_larger_than_the_chunk_size_is_413(api, headers, small_chunks):
    data = png_of(SMALL_CHUNK + 1000)
    created = create_media(api, headers, data)
    response = api.put(path_and_query(created["upload"]["url"]), content=data)
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "chunk_too_large"


def test_streamed_body_beyond_the_chunk_size_keeps_only_one_chunk(
    api, headers, db_session, settings, small_chunks
):
    """Without Content-Length (streamed), bytes past the chunk size are never written."""
    data = png_of(SMALL_CHUNK + 5000)

    def body():
        for index in range(0, len(data), 4096):
            yield data[index : index + 4096]

    created = create_media(api, headers, data)
    response = api.put(path_and_query(created["upload"]["url"]), content=body())
    assert response.status_code == 413
    error = response.json()["error"]
    assert error["code"] == "chunk_too_large" and error["received_bytes"] == SMALL_CHUNK
    record = db_session.get(Media, uuid.UUID(created["media"]["id"]))
    assert (settings.media_storage_path / record.storage_key).read_bytes() == data[:SMALL_CHUNK]


def test_chunks_of_exactly_the_chunk_size_upload_a_larger_file(
    api, headers, settings, small_chunks
):
    data = png_of(2 * SMALL_CHUNK + 123)
    created = create_media(api, headers, data)
    url = created["upload"]["url"]
    for start in range(0, len(data), SMALL_CHUNK):
        response = put_chunk(api, url, data[start : start + SMALL_CHUNK], start, len(data))
        assert response.status_code == 200, response.text
    assert response.json() == {"received_bytes": len(data)}
    media_id = created["media"]["id"]
    assert api.post(f"/api/v1/media/{media_id}/complete", headers=headers).status_code == 202


def test_max_upload_bytes_stays_the_file_size_limit(api, headers, settings, small_chunks):
    settings.media_max_upload_bytes = 1000
    body = {
        "filename": "a.png",
        "content_type": "image/png",
        "size_bytes": 1001,
        "checksum_sha256": "0" * 64,
    }
    response = api.post("/api/v1/media", json=body, headers=headers)
    assert response.status_code == 413 and response.json()["error"]["code"] == "file_too_large"


# --- ?status= filter --------------------------------------------------------------------


def test_list_filters_by_status_with_project_and_cursor(api, headers, settings):
    project = api.post("/api/v1/projects", json={"name": "Trip", "kind": "photo"}, headers=headers)
    assert project.status_code == 201, project.text
    project_id = project.json()["id"]
    pending = [create_media(api, headers, b"abc")["media"]["id"] for _ in range(3)]
    in_project = create_media(api, headers, b"abc", project_id=project_id)["media"]["id"]
    done = upload_whole(api, headers, image_bytes())["media"]["id"]
    assert run_once(api.app.state.database, settings)[1] == "succeeded"

    def ids(**params):
        response = api.get("/api/v1/media", params=params, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    assert [m["id"] for m in ids(status="ready")["items"]] == [done]
    assert ids(status="processing")["items"] == []
    assert {m["id"] for m in ids(status="pending_upload")["items"]} == {*pending, in_project}
    assert [m["id"] for m in ids(status="pending_upload", project_id=project_id)["items"]] == [
        in_project
    ]
    assert ids(status="ready", project_id=project_id)["items"] == []
    # Pages of 2 keep the filter.
    first = ids(status="pending_upload", limit=2)
    second = ids(status="pending_upload", limit=2, cursor=first["next_cursor"])
    assert first["next_cursor"] and second["next_cursor"] is None
    paged = [m["id"] for m in first["items"] + second["items"]]
    assert sorted(paged) == sorted([*pending, in_project]) and len(set(paged)) == 4
    assert all(m["status"] == "pending_upload" for m in first["items"] + second["items"])


@pytest.mark.parametrize("value", ["deleted", "READY", "", "cancelled"])
def test_unknown_status_filter_is_422(api, headers, value):
    response = api.get("/api/v1/media", params={"status": value}, headers=headers)
    assert response.status_code == 422


# --- Resume after a page reload ----------------------------------------------------------


def test_resume_after_a_reload_with_only_the_media_id(api, headers, settings, small_chunks):
    """Create, upload a part, forget everything, list pending, upload-status, continue,
    complete and process: what the web client does after a page reload."""
    data = image_bytes((800, 600), "PNG", color=(10, 120, 200))
    data += b"\x00" * max(0, SMALL_CHUNK + 1000 - len(data))  # trailing bytes: still a PNG
    created = create_media(api, headers, data, filename="reload.png")
    put_chunk(api, created["upload"]["url"], data[:SMALL_CHUNK], 0, len(data))
    del created  # the page reloads: the upload URL and the local state are gone

    pending = api.get("/api/v1/media", params={"status": "pending_upload"}, headers=headers)
    items = pending.json()["items"]
    assert [m["filename"] for m in items] == ["reload.png"]
    media = items[0]
    assert media["received_bytes"] == SMALL_CHUNK and media["size_bytes"] == len(data)

    status = api.get(f"/api/v1/media/{media['id']}/upload-status", headers=headers).json()
    assert status["received_bytes"] == SMALL_CHUNK and status["size_bytes"] == len(data)
    target = status["upload"]
    assert target["method"] == "PUT" and target["chunk_size"] == SMALL_CHUNK
    received = status["received_bytes"]
    while received < len(data):
        part = data[received : received + target["chunk_size"]]
        response = put_chunk(api, target["url"], part, received, len(data))
        assert response.status_code == 200, response.text
        received = response.json()["received_bytes"]

    completed = api.post(f"/api/v1/media/{media['id']}/complete", headers=headers)
    assert completed.status_code == 202
    assert run_once(api.app.state.database, settings)[1] == "succeeded"
    job = api.get(f"/api/v1/jobs/{completed.json()['job_id']}", headers=headers).json()
    assert job["status"] == "succeeded"
    final = api.get(f"/api/v1/media/{media['id']}", headers=headers).json()
    assert final["status"] == "ready" and final["error"] is None
    assert final["width"] == 800 and final["height"] == 600
    pending = api.get("/api/v1/media", params={"status": "pending_upload"}, headers=headers)
    assert pending.json()["items"] == []
    status = api.get(f"/api/v1/media/{media['id']}/upload-status", headers=headers).json()
    assert status["upload"] is None and status["received_bytes"] == len(data)
