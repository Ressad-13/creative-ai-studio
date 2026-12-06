import uuid

import pytest

from app.models.media import Media
from app.services.media import sanitize_filename
from tests.test_media_support import create_media, image_bytes, sha256, upload_whole


@pytest.fixture
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


def body(**overrides):
    values = {
        "filename": "photo.png",
        "content_type": "image/png",
        "size_bytes": 1000,
        "checksum_sha256": "a" * 64,
    }
    values.update(overrides)
    return values


def new_project(api, headers) -> str:
    response = api.post("/api/v1/projects", json={"name": "P", "kind": "photo"}, headers=headers)
    assert response.status_code == 201
    return response.json()["id"]


def test_create_returns_the_media_and_a_signed_upload_target(api, headers, settings):
    project_id = new_project(api, headers)
    response = api.post(
        "/api/v1/media",
        json=body(project_id=project_id, checksum_sha256="AB" * 32),
        headers=headers,
    )
    assert response.status_code == 201
    data = response.json()
    media = data["media"]
    assert media["status"] == "pending_upload"
    assert media["received_bytes"] == 0
    assert media["project_id"] == project_id
    assert media["checksum_sha256"] == "ab" * 32
    assert media["thumbnail_available"] is False
    assert media["width"] is None and media["duration_ms"] is None
    assert media["version"] == 1
    upload = data["upload"]
    assert upload["method"] == "PUT"
    assert upload["chunk_size"] > 0
    assert upload["url"].startswith(
        f"{settings.public_api_url}/api/v1/media/{media['id']}/content?expires="
    )
    assert "&signature=" in upload["url"]
    assert upload["expires_at"]


def test_create_requires_authentication(api):
    assert api.post("/api/v1/media", json=body()).status_code == 401


@pytest.mark.parametrize(
    "content_type", ["text/html", "application/x-msdownload", "image/svg+xml", "video/x-msvideo"]
)
def test_unsupported_type_is_415(api, headers, content_type):
    response = api.post("/api/v1/media", json=body(content_type=content_type), headers=headers)
    assert response.status_code == 415
    assert response.json()["error"]["code"] == "unsupported_media_type"


def test_content_type_is_normalized(api, headers):
    response = api.post(
        "/api/v1/media", json=body(content_type=" Image/JPEG; q=1"), headers=headers
    )
    assert response.status_code == 201
    assert response.json()["media"]["content_type"] == "image/jpeg"


def test_too_large_is_413(api, headers, settings):
    response = api.post(
        "/api/v1/media",
        json=body(size_bytes=settings.media_max_upload_bytes + 1),
        headers=headers,
    )
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "file_too_large"


@pytest.mark.parametrize(
    "overrides",
    [
        {"checksum_sha256": "a" * 63},
        {"checksum_sha256": "g" * 64},
        {"size_bytes": 0},
        {"size_bytes": -5},
        {"filename": ""},
        {"project_id": "not-a-uuid"},
        {"unexpected": True},
    ],
)
def test_invalid_body_is_422(api, headers, overrides):
    response = api.post("/api/v1/media", json=body(**overrides), headers=headers)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


def test_filename_with_path_is_sanitized_and_never_used_for_storage(
    api, headers, db_session, settings
):
    response = api.post(
        "/api/v1/media", json=body(filename="../../etc/pass\x00wd"), headers=headers
    )
    media = response.json()["media"]
    assert media["filename"] == "passwd"
    record = db_session.get(Media, uuid.UUID(media["id"]))
    assert ".." not in record.storage_key and "passwd" not in record.storage_key
    assert record.storage_key.endswith(f"{uuid.UUID(media['id']).hex}/original")


@pytest.mark.parametrize(
    ("raw", "clean"),
    [
        ("C:\\Users\\me\\photo.jpg", "photo.jpg"),
        ("..", "file"),
        (".htaccess", "htaccess"),
        ("   ", "file"),
        ("été 2026.png", "été 2026.png"),
        ("a" * 300 + ".png", "a" * 251 + ".png"),
    ],
)
def test_sanitize_filename(raw, clean):
    assert sanitize_filename(raw) == clean


def test_get_media(api, headers, user, user_factory, auth_headers):
    created = create_media(api, headers, b"x" * 10)
    media_id = created["media"]["id"]
    response = api.get(f"/api/v1/media/{media_id}", headers=headers)
    assert response.status_code == 200
    assert response.json()["id"] == media_id
    assert api.get(f"/api/v1/media/{media_id}").status_code == 401
    other = auth_headers(user_factory())
    response = api.get(f"/api/v1/media/{media_id}", headers=other)
    assert response.status_code == 404
    assert api.get(f"/api/v1/media/{uuid.uuid4()}", headers=headers).status_code == 404
    assert api.get("/api/v1/media/not-a-uuid", headers=headers).status_code == 422


def test_list_is_newest_first_with_a_stable_cursor(api, headers, user_factory, auth_headers):
    ids = [create_media(api, headers, bytes([i]) * 5)["media"]["id"] for i in range(5)]
    create_media(api, auth_headers(user_factory()), b"other")
    seen = []
    cursor = None
    while True:
        params = {"limit": 2, **({"cursor": cursor} if cursor else {})}
        response = api.get("/api/v1/media", params=params, headers=headers)
        assert response.status_code == 200
        page = response.json()
        seen += [item["id"] for item in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert seen == list(reversed(ids))


def test_list_filters_by_project(api, headers):
    project_id = new_project(api, headers)
    in_project = create_media(api, headers, b"a", project_id=project_id)["media"]["id"]
    create_media(api, headers, b"b")
    response = api.get("/api/v1/media", params={"project_id": project_id}, headers=headers)
    assert [item["id"] for item in response.json()["items"]] == [in_project]


def test_list_errors(api, headers):
    assert api.get("/api/v1/media").status_code == 401
    assert api.get("/api/v1/media", params={"limit": 0}, headers=headers).status_code == 422
    assert api.get("/api/v1/media", params={"limit": 201}, headers=headers).status_code == 422
    response = api.get("/api/v1/media", params={"cursor": "%%%garbage"}, headers=headers)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_cursor"


def test_delete_removes_the_record_file_and_thumbnail(api, headers, settings, db_session):
    from app.workers.jobs import run_once

    data = image_bytes()
    completed = upload_whole(api, headers, data)
    media_id = completed["media"]["id"]
    assert run_once(api.app.state.database, settings) is not None
    record = db_session.get(Media, uuid.UUID(media_id))
    original = settings.media_storage_path / record.storage_key
    thumbnail = settings.media_storage_path / record.thumbnail_key
    assert original.is_file() and thumbnail.is_file()

    response = api.delete(f"/api/v1/media/{media_id}", headers=headers)
    assert response.status_code == 204
    assert not original.exists() and not thumbnail.exists()
    assert not original.parent.exists()
    db_session.expire_all()
    assert db_session.get(Media, uuid.UUID(media_id)) is None
    assert api.get(f"/api/v1/media/{media_id}", headers=headers).status_code == 404
    assert api.delete(f"/api/v1/media/{media_id}", headers=headers).status_code == 404


def test_delete_of_a_partial_upload_removes_the_partial_file(api, headers, settings, db_session):
    from tests.test_media_support import put_chunk

    created = create_media(api, headers, b"0123456789")
    assert put_chunk(api, created["upload"]["url"], b"01234", 0, 10).status_code == 200
    record = db_session.get(Media, uuid.UUID(created["media"]["id"]))
    path = settings.media_storage_path / record.storage_key
    assert path.is_file()
    assert api.delete(f"/api/v1/media/{record.id}", headers=headers).status_code == 204
    assert not path.exists()


def test_delete_errors(api, headers, user_factory, auth_headers):
    media_id = create_media(api, headers, b"abc")["media"]["id"]
    assert api.delete(f"/api/v1/media/{media_id}").status_code == 401
    other = auth_headers(user_factory())
    assert api.delete(f"/api/v1/media/{media_id}", headers=other).status_code == 404
    response = api.delete(f"/api/v1/media/{media_id}", headers={**headers, "If-Match": "7"})
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "version_conflict"
    response = api.delete(f"/api/v1/media/{media_id}", headers={**headers, "If-Match": "1"})
    assert response.status_code == 204


def test_create_does_not_accept_checksum_of_wrong_length(api, headers):
    data = b"x"
    response = api.post(
        "/api/v1/media",
        json=body(size_bytes=1, checksum_sha256=sha256(data)[:-1]),
        headers=headers,
    )
    assert response.status_code == 422
