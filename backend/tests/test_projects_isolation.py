"""Isolation: another user's projects, history, versions, photo state and media are invisible."""

from __future__ import annotations

import uuid

import pytest

from app.models.media import Media
from tests.test_projects_support import BASE, append, assert_error, create_project


@pytest.fixture
def ada(user_factory):
    return user_factory()


@pytest.fixture
def bob(user_factory):
    return user_factory()


def ready_image(db_session, owner) -> str:
    media = Media(
        owner_id=owner.id,
        filename="a.jpg",
        content_type="image/jpeg",
        size_bytes=1,
        checksum_sha256="0" * 64,
        status="ready",
        storage_key=f"test/{uuid.uuid4()}",
    )
    db_session.add(media)
    db_session.commit()
    return str(media.id)


def history_body(base: int) -> dict:
    return {"base_sequence": base, "client_operation_id": str(uuid.uuid4())}


def requests_for(project_id: str, version_id: str, base: int, media_id: str):
    p, v = project_id, version_id
    operation = {
        "type": "photo.source",
        "parameters": {"media_id": media_id},
        **history_body(base),
    }
    return [
        ("GET", f"{BASE}/{p}", None),
        ("PATCH", f"{BASE}/{p}", {"name": "x"}),
        ("DELETE", f"{BASE}/{p}", None),
        ("DELETE", f"{BASE}/{p}?permanent=true", None),
        ("POST", f"{BASE}/{p}/restore", None),
        ("POST", f"{BASE}/{p}/duplicate", {}),
        ("GET", f"{BASE}/{p}/operations", None),
        ("POST", f"{BASE}/{p}/operations", operation),
        ("POST", f"{BASE}/{p}/operations/undo", history_body(base)),
        ("POST", f"{BASE}/{p}/operations/redo", history_body(base)),
        ("GET", f"{BASE}/{p}/versions", None),
        ("POST", f"{BASE}/{p}/versions", {"name": "x"}),
        ("POST", f"{BASE}/{p}/versions/{v}/restore", history_body(base)),
        ("DELETE", f"{BASE}/{p}/versions/{v}", None),
        ("GET", f"{BASE}/{p}/photo-state", None),
    ]


def test_another_users_project_answers_404_like_an_unknown_one(
    api, db_session, ada, bob, auth_headers
):
    ada_headers, bob_headers = auth_headers(ada), auth_headers(bob)
    project = create_project(api, ada_headers)
    pid = project["id"]
    media_id = ready_image(db_session, ada)
    response = append(
        api, ada_headers, pid, 0, type="photo.source", parameters={"media_id": media_id}
    )
    assert response.status_code == 201
    version = api.post(f"{BASE}/{pid}/versions", json={"name": "v"}, headers=ada_headers).json()
    before = api.get(f"{BASE}/{pid}/photo-state", headers=ada_headers).json()

    unknown = requests_for(str(uuid.uuid4()), str(uuid.uuid4()), 1, media_id)
    for (method, url, body), (_, unknown_url, unknown_body) in zip(
        requests_for(pid, version["id"], 1, media_id), unknown, strict=True
    ):
        response = api.request(method, url, json=body, headers=bob_headers)
        reference = api.request(method, unknown_url, json=unknown_body, headers=bob_headers)
        assert response.status_code == 404, (method, url, response.text)
        # Same answer as for an id that does not exist: nothing reveals the project.
        assert response.json() == reference.json(), (method, url)

    # Ada's project is untouched.
    project_now = api.get(f"{BASE}/{pid}", headers=ada_headers).json()
    assert project_now["head_sequence"] == 1 and project_now["deleted_at"] is None
    assert project_now["name"] == project["name"]
    assert api.get(f"{BASE}/{pid}/photo-state", headers=ada_headers).json() == before
    listing = api.get(f"{BASE}?include_deleted=true", headers=bob_headers).json()
    assert listing["items"] == []


def test_a_version_of_another_users_project_is_not_found_from_bobs_project(
    api, ada, bob, auth_headers
):
    ada_headers, bob_headers = auth_headers(ada), auth_headers(bob)
    ada_project = create_project(api, ada_headers)
    version = api.post(
        f"{BASE}/{ada_project['id']}/versions", json={"name": "v"}, headers=ada_headers
    ).json()
    bob_project = create_project(api, bob_headers)
    url = f"{BASE}/{bob_project['id']}/versions/{version['id']}"
    assert_error(
        api.post(f"{url}/restore", json=history_body(0), headers=bob_headers), 404, "not_found"
    )
    assert_error(api.delete(url, headers=bob_headers), 404, "not_found")


def test_photo_source_with_another_users_media_looks_like_an_unknown_media(
    api, db_session, ada, bob, auth_headers
):
    bob_headers = auth_headers(bob)
    project = create_project(api, bob_headers)
    adas_media = ready_image(db_session, ada)

    response = append(
        api, bob_headers, project["id"], 0, type="photo.source", parameters={"media_id": adas_media}
    )
    unknown = append(
        api,
        bob_headers,
        project["id"],
        0,
        type="photo.source",
        parameters={"media_id": str(uuid.uuid4())},
    )
    error = assert_error(response, 422, "media_not_found")
    assert error == assert_error(unknown, 422, "media_not_found")
    assert api.get(f"{BASE}/{project['id']}", headers=bob_headers).json()["head_sequence"] == 0


def test_a_duplicate_keeps_the_source_of_its_owner_only(api, db_session, ada, auth_headers):
    headers = auth_headers(ada)
    project = create_project(api, headers)
    media_id = ready_image(db_session, ada)
    append(api, headers, project["id"], 0, type="photo.source", parameters={"media_id": media_id})
    copy = api.post(f"{BASE}/{project['id']}/duplicate", json={}, headers=headers).json()
    state = api.get(f"{BASE}/{copy['id']}/photo-state", headers=headers).json()
    assert state["source_media_id"] == media_id
