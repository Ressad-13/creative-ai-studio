"""Projects API: create, list, get, rename, trash, delete, duplicate (PRJ-001 to 004, 017)."""

import uuid
from datetime import datetime

import pytest
from sqlalchemy import func, select

from app.api.router import discover_route_modules
from app.api.routes import projects as projects_routes
from app.models.projects import Project, ProjectOperation, ProjectVersion
from tests.test_projects_support import BASE, append_ok, assert_error, create_project


@pytest.fixture
def owner(user_factory):
    return user_factory("owner@example.com")


@pytest.fixture
def headers(owner, auth_headers):
    return auth_headers(owner)


@pytest.fixture
def other_headers(user_factory, auth_headers):
    return auth_headers(user_factory("other@example.com"))


def test_router_is_discovered_under_its_prefix():
    assert projects_routes in discover_route_modules()
    assert projects_routes.router.prefix == BASE


# --- Create ------------------------------------------------------------------


def test_create_project(api, headers, owner, db_session):
    response = api.post(BASE, json={"name": "  Summer trip  ", "kind": "video"}, headers=headers)

    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "Summer trip"
    assert body["kind"] == "video"
    assert body["version"] == 1
    assert body["head_sequence"] == 0
    assert body["deleted_at"] is None
    assert response.headers["etag"] == '"1"'
    created = datetime.fromisoformat(body["created_at"])
    assert created.tzinfo is not None
    assert body["updated_at"] == body["created_at"]
    row = db_session.get(Project, uuid.UUID(body["id"]))
    assert row is not None and row.owner_id == owner.id
    assert set(body) == {
        "id",
        "name",
        "kind",
        "created_at",
        "updated_at",
        "version",
        "head_sequence",
        "deleted_at",
    }


@pytest.mark.parametrize("kind", ["photo", "video", "audio", "mixed"])
def test_create_accepts_every_kind(api, headers, kind):
    assert create_project(api, headers, kind=kind)["kind"] == kind


@pytest.mark.parametrize(
    "payload",
    [
        {"name": "", "kind": "photo"},
        {"name": "   ", "kind": "photo"},
        {"name": "x" * 201, "kind": "photo"},
        {"name": "Trip", "kind": "image"},
        {"name": "Trip"},
        {"kind": "photo"},
        {"name": "Trip", "kind": "photo", "owner_id": str(uuid.uuid4())},
    ],
)
def test_create_rejects_invalid_bodies(api, headers, payload):
    assert_error(api.post(BASE, json=payload, headers=headers), 422, "validation_error")


def test_create_accepts_200_characters(api, headers):
    assert create_project(api, headers, name="x" * 200)["name"] == "x" * 200


def test_every_endpoint_requires_authentication(api, headers):
    project = create_project(api, headers)
    pid = project["id"]
    vid = str(uuid.uuid4())
    calls = [
        ("post", BASE),
        ("get", BASE),
        ("get", f"{BASE}/{pid}"),
        ("patch", f"{BASE}/{pid}"),
        ("delete", f"{BASE}/{pid}"),
        ("post", f"{BASE}/{pid}/restore"),
        ("post", f"{BASE}/{pid}/duplicate"),
        ("post", f"{BASE}/{pid}/operations"),
        ("get", f"{BASE}/{pid}/operations"),
        ("post", f"{BASE}/{pid}/operations/undo"),
        ("post", f"{BASE}/{pid}/operations/redo"),
        ("post", f"{BASE}/{pid}/versions"),
        ("get", f"{BASE}/{pid}/versions"),
        ("post", f"{BASE}/{pid}/versions/{vid}/restore"),
        ("delete", f"{BASE}/{pid}/versions/{vid}"),
    ]
    for method, url in calls:
        response = api.request(method, url, headers={"Authorization": "Bearer not-a-token"})
        assert_error(response, 401, "unauthorized")
        assert_error(api.request(method, url), 401, "unauthorized")


# --- Get and isolation -------------------------------------------------------


def test_get_project(api, headers):
    project = create_project(api, headers)
    response = api.get(f"{BASE}/{project['id']}", headers=headers)
    assert response.status_code == 200
    assert response.json() == project


def test_unknown_or_malformed_id(api, headers):
    assert_error(api.get(f"{BASE}/{uuid.uuid4()}", headers=headers), 404, "not_found")
    assert_error(api.get(f"{BASE}/not-a-uuid", headers=headers), 422, "validation_error")


def test_another_users_project_is_not_found_everywhere(api, headers, other_headers, db_session):
    project = create_project(api, headers, name="Mine")
    pid = project["id"]
    append_ok(api, headers, pid, 1)
    version = api.post(f"{BASE}/{pid}/versions", json={"name": "v1"}, headers=headers).json()
    revert = {"base_sequence": 1, "client_operation_id": str(uuid.uuid4())}
    calls = [
        ("get", f"{BASE}/{pid}", None),
        ("patch", f"{BASE}/{pid}", {"name": "Stolen"}),
        ("delete", f"{BASE}/{pid}", None),
        ("delete", f"{BASE}/{pid}?permanent=true", None),
        ("post", f"{BASE}/{pid}/restore", None),
        ("post", f"{BASE}/{pid}/duplicate", {}),
        (
            "post",
            f"{BASE}/{pid}/operations",
            {
                "type": "photo.crop",
                "parameters": {},
                "base_sequence": 1,
                "client_operation_id": str(uuid.uuid4()),
            },
        ),
        ("get", f"{BASE}/{pid}/operations", None),
        ("post", f"{BASE}/{pid}/operations/undo", revert),
        ("post", f"{BASE}/{pid}/operations/redo", revert),
        ("post", f"{BASE}/{pid}/versions", {"name": "v2"}),
        ("get", f"{BASE}/{pid}/versions", None),
        ("post", f"{BASE}/{pid}/versions/{version['id']}/restore", revert),
        ("delete", f"{BASE}/{pid}/versions/{version['id']}", None),
    ]
    for method, url, body in calls:
        response = api.request(method, url, json=body, headers=other_headers)
        assert_error(response, 404, "not_found")

    # Nothing changed and nothing leaked into the other user's list.
    assert api.get(BASE, headers=other_headers).json() == {"items": [], "next_cursor": None}
    after = api.get(f"{BASE}/{pid}", headers=headers).json()
    assert after["name"] == "Mine" and after["head_sequence"] == 1 and after["deleted_at"] is None
    assert db_session.scalar(select(func.count()).select_from(Project)) == 1
    assert db_session.scalar(select(func.count()).select_from(ProjectVersion)) == 1


# --- List and pagination -----------------------------------------------------


def test_list_is_ordered_by_last_update(api, headers):
    first = create_project(api, headers, name="First")
    second = create_project(api, headers, name="Second")
    third = create_project(api, headers, name="Third")
    # Touch the first one: it becomes the most recent.
    api.patch(f"{BASE}/{first['id']}", json={"name": "First again"}, headers=headers)

    body = api.get(BASE, headers=headers).json()
    assert [item["id"] for item in body["items"]] == [first["id"], third["id"], second["id"]]
    assert body["next_cursor"] is None


def test_list_pagination_is_stable_and_complete(api, headers, owner, db_session):
    ids = {create_project(api, headers, name=f"P{index}")["id"] for index in range(7)}
    # Several projects with the same updated_at: ties are ordered by id.
    same_time = db_session.scalar(select(Project.updated_at).limit(1))
    for row in db_session.scalars(select(Project).limit(4)):
        row.updated_at = same_time
    db_session.commit()

    seen, cursor, pages = [], None, 0
    while True:
        params = {"limit": 3, **({"cursor": cursor} if cursor else {})}
        response = api.get(BASE, params=params, headers=headers)
        assert response.status_code == 200
        body = response.json()
        assert len(body["items"]) <= 3
        seen += [item["id"] for item in body["items"]]
        pages += 1
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert pages == 3
    assert len(seen) == len(set(seen)) == 7
    assert set(seen) == ids

    full = [item for item in api.get(BASE, headers=headers).json()["items"]]
    assert [item["id"] for item in full] == seen
    keys = [(-datetime.fromisoformat(i["updated_at"]).timestamp(), i["id"]) for i in full]
    assert keys == sorted(keys)


def test_list_limit_and_cursor_validation(api, headers):
    create_project(api, headers)
    for params in ({"limit": 0}, {"limit": 201}, {"limit": "x"}):
        assert_error(api.get(BASE, params=params, headers=headers), 422, "validation_error")
    for cursor in ("garbage", "e30", "eyJ0IjoxLCJpZCI6Mn0"):
        response = api.get(BASE, params={"cursor": cursor}, headers=headers)
        assert_error(response, 422, "invalid_cursor")
    assert len(api.get(BASE, params={"limit": 200}, headers=headers).json()["items"]) == 1


def test_list_hides_the_trash_unless_asked(api, headers):
    kept = create_project(api, headers, name="Kept")
    trashed = create_project(api, headers, name="Trashed")
    assert api.delete(f"{BASE}/{trashed['id']}", headers=headers).status_code == 204

    def ids(**params):
        return [i["id"] for i in api.get(BASE, params=params, headers=headers).json()["items"]]

    assert ids() == [kept["id"]]
    assert ids(include_deleted="false") == [kept["id"]]
    assert set(ids(include_deleted="true")) == {kept["id"], trashed["id"]}
    assert ids(only_deleted="true") == [trashed["id"]]


# --- Rename ------------------------------------------------------------------


def test_rename_with_if_match(api, headers):
    project = create_project(api, headers)
    url = f"{BASE}/{project['id']}"

    response = api.patch(url, json={"name": " Winter "}, headers={**headers, "If-Match": "1"})
    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "Winter"
    assert body["version"] == 2
    assert response.headers["etag"] == '"2"'
    assert body["updated_at"] > project["updated_at"]

    # ETag forms are accepted too.
    response = api.patch(url, json={"name": "Spring"}, headers={**headers, "If-Match": 'W/"2"'})
    assert response.status_code == 200 and response.json()["version"] == 3


def test_rename_with_outdated_version_conflicts(api, headers):
    project = create_project(api, headers)
    url = f"{BASE}/{project['id']}"
    api.patch(url, json={"name": "First client"}, headers={**headers, "If-Match": "1"})

    response = api.patch(url, json={"name": "Second client"}, headers={**headers, "If-Match": "1"})
    error = assert_error(response, 409, "version_conflict")
    assert error["current_version"] == 2
    assert api.get(url, headers=headers).json()["name"] == "First client"


def test_rename_without_if_match_and_no_op(api, headers):
    project = create_project(api, headers)
    url = f"{BASE}/{project['id']}"
    assert api.patch(url, json={}, headers=headers).json()["version"] == 1
    assert api.patch(url, json={"name": "Trip"}, headers=headers).json()["version"] == 1
    assert api.patch(url, json={"name": "Other"}, headers=headers).json()["version"] == 2


@pytest.mark.parametrize("value", ["abc", "-1", "1.5", ""])
def test_rename_rejects_a_malformed_if_match(api, headers, value):
    project = create_project(api, headers)
    response = api.patch(
        f"{BASE}/{project['id']}", json={"name": "X"}, headers={**headers, "If-Match": value}
    )
    assert_error(response, 422, "invalid_if_match")


@pytest.mark.parametrize("payload", [{"name": ""}, {"name": "x" * 201}, {"kind": "audio"}])
def test_rename_rejects_invalid_bodies(api, headers, payload):
    project = create_project(api, headers)
    response = api.patch(f"{BASE}/{project['id']}", json=payload, headers=headers)
    assert_error(response, 422, "validation_error")


# --- Trash -------------------------------------------------------------------


def test_trash_and_restore(api, headers):
    project = create_project(api, headers)
    url = f"{BASE}/{project['id']}"

    assert api.delete(url, headers=headers).status_code == 204
    trashed = api.get(url, headers=headers).json()
    assert trashed["deleted_at"] is not None
    assert trashed["version"] == 2
    # Moving to the trash again is harmless.
    assert api.delete(url, headers=headers).status_code == 204
    assert api.get(url, headers=headers).json()["version"] == 2

    response = api.post(f"{url}/restore", headers=headers)
    assert response.status_code == 200
    restored = response.json()
    assert restored["deleted_at"] is None
    assert restored["version"] == 3
    assert_error(api.post(f"{url}/restore", headers=headers), 409, "project_not_in_trash")


def test_a_trashed_project_is_read_only(api, headers):
    project = create_project(api, headers)
    pid = project["id"]
    append_ok(api, headers, pid, 1)
    version = api.post(f"{BASE}/{pid}/versions", json={"name": "v"}, headers=headers).json()
    api.delete(f"{BASE}/{pid}", headers=headers)
    revert = {"base_sequence": 1, "client_operation_id": str(uuid.uuid4())}

    assert_error(
        api.patch(f"{BASE}/{pid}", json={"name": "X"}, headers=headers), 409, "project_in_trash"
    )
    assert_error(api.post(f"{BASE}/{pid}/duplicate", headers=headers), 409, "project_in_trash")
    for url, body in [
        (f"{BASE}/{pid}/operations/undo", revert),
        (f"{BASE}/{pid}/operations/redo", revert),
        (f"{BASE}/{pid}/versions", {"name": "v2"}),
        (f"{BASE}/{pid}/versions/{version['id']}/restore", revert),
    ]:
        assert_error(api.post(url, json=body, headers=headers), 409, "project_in_trash")
    assert_error(
        api.delete(f"{BASE}/{pid}/versions/{version['id']}", headers=headers),
        409,
        "project_in_trash",
    )
    # Reading still works.
    assert api.get(f"{BASE}/{pid}/operations", headers=headers).status_code == 200
    assert api.get(f"{BASE}/{pid}/versions", headers=headers).status_code == 200


def test_delete_with_outdated_if_match_conflicts(api, headers):
    project = create_project(api, headers)
    url = f"{BASE}/{project['id']}"
    api.patch(url, json={"name": "Renamed"}, headers=headers)
    assert_error(api.delete(url, headers={**headers, "If-Match": "1"}), 409, "version_conflict")
    assert api.delete(url, headers={**headers, "If-Match": "2"}).status_code == 204


def test_permanent_delete_only_from_the_trash(api, headers, db_session):
    project = create_project(api, headers)
    pid = project["id"]
    append_ok(api, headers, pid, 3)
    api.post(f"{BASE}/{pid}/versions", json={"name": "v"}, headers=headers)
    other = create_project(api, headers, name="Other")
    append_ok(api, headers, other["id"], 2)

    response = api.delete(f"{BASE}/{pid}", params={"permanent": "true"}, headers=headers)
    assert_error(response, 409, "project_not_in_trash")

    api.delete(f"{BASE}/{pid}", headers=headers)
    response = api.delete(f"{BASE}/{pid}", params={"permanent": "true"}, headers=headers)
    assert response.status_code == 204
    assert_error(api.get(f"{BASE}/{pid}", headers=headers), 404, "not_found")
    pid_uuid = uuid.UUID(pid)
    count = select(func.count()).select_from(ProjectOperation)
    assert db_session.scalar(count.where(ProjectOperation.project_id == pid_uuid)) == 0
    versions = select(func.count()).select_from(ProjectVersion)
    assert db_session.scalar(versions.where(ProjectVersion.project_id == pid_uuid)) == 0
    # The other project is untouched.
    assert db_session.scalar(count) == 2
    assert api.get(f"{BASE}/{other['id']}", headers=headers).json()["head_sequence"] == 2


def test_deleting_the_user_deletes_the_projects(api, headers, owner, db_session):
    project = create_project(api, headers)
    append_ok(api, headers, project["id"], 2)
    api.post(f"{BASE}/{project['id']}/versions", json={"name": "v"}, headers=headers)
    db_session.delete(db_session.merge(owner))
    db_session.commit()
    for model in (Project, ProjectOperation, ProjectVersion):
        assert db_session.scalar(select(func.count()).select_from(model)) == 0


# --- Duplicate ---------------------------------------------------------------


def test_duplicate_copies_history_and_versions(api, headers):
    project = create_project(api, headers, name="Original", kind="mixed")
    pid = project["id"]
    operations = append_ok(api, headers, pid, 3)
    version = api.post(f"{BASE}/{pid}/versions", json={"name": "Draft"}, headers=headers).json()

    response = api.post(f"{BASE}/{pid}/duplicate", headers=headers)
    assert response.status_code == 201
    copy = response.json()
    assert copy["id"] != pid
    assert copy["name"] == "Original (copy)"
    assert copy["kind"] == "mixed"
    assert copy["head_sequence"] == 3
    assert copy["version"] == 1
    assert copy["deleted_at"] is None

    copied_ops = api.get(f"{BASE}/{copy['id']}/operations", headers=headers).json()["items"]
    assert [op["sequence"] for op in copied_ops] == [1, 2, 3]
    assert [op["parameters"] for op in copied_ops] == [op["parameters"] for op in operations]
    assert [op["type"] for op in copied_ops] == [op["type"] for op in operations]
    assert all(op["project_id"] == copy["id"] for op in copied_ops)
    assert not {op["id"] for op in copied_ops} & {op["id"] for op in operations}

    copied_versions = api.get(f"{BASE}/{copy['id']}/versions", headers=headers).json()["items"]
    assert len(copied_versions) == 1
    assert copied_versions[0]["id"] != version["id"]
    assert copied_versions[0]["name"] == "Draft"
    assert copied_versions[0]["sequence"] == 3

    # The two projects now evolve independently.
    append_ok(api, headers, copy["id"], 1, start=3)
    assert api.get(f"{BASE}/{pid}", headers=headers).json()["head_sequence"] == 3
    assert api.get(f"{BASE}/{copy['id']}", headers=headers).json()["head_sequence"] == 4


def test_duplicate_with_a_name_and_long_names(api, headers):
    project = create_project(api, headers, name="y" * 200)
    response = api.post(
        f"{BASE}/{project['id']}/duplicate", json={"name": " Mine "}, headers=headers
    )
    assert response.status_code == 201 and response.json()["name"] == "Mine"

    response = api.post(f"{BASE}/{project['id']}/duplicate", json={}, headers=headers)
    name = response.json()["name"]
    assert len(name) == 200 and name.endswith(" (copy)")

    response = api.post(f"{BASE}/{project['id']}/duplicate", json={"name": ""}, headers=headers)
    assert_error(response, 422, "validation_error")


def test_duplicate_an_empty_project(api, headers):
    project = create_project(api, headers)
    copy = api.post(f"{BASE}/{project['id']}/duplicate", headers=headers).json()
    assert copy["head_sequence"] == 0
    assert api.get(f"{BASE}/{copy['id']}/operations", headers=headers).json()["items"] == []
