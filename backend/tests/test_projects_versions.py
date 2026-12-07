"""Named versions (PRJ-016) and version restore as a history operation (PRJ-015)."""

import uuid

import pytest

from tests.test_projects_support import BASE, append, append_ok, assert_error, create_project


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


@pytest.fixture
def project(api, headers):
    return create_project(api, headers)


def versions_url(project):
    return f"{BASE}/{project['id']}/versions"


def test_create_version_at_the_current_head(api, headers, project):
    append_ok(api, headers, project["id"], 2)
    response = api.post(versions_url(project), json={"name": "  Before colour  "}, headers=headers)

    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "Before colour"
    assert body["sequence"] == 2
    assert body["project_id"] == project["id"]
    assert set(body) == {"id", "project_id", "name", "sequence", "created_at"}
    # A version does not change the history.
    assert api.get(f"{BASE}/{project['id']}", headers=headers).json()["head_sequence"] == 2


def test_version_of_an_empty_project(api, headers, project):
    body = api.post(versions_url(project), json={"name": "Empty"}, headers=headers).json()
    assert body["sequence"] == 0


@pytest.mark.parametrize("payload", [{}, {"name": ""}, {"name": " "}, {"name": "x" * 201}])
def test_create_version_validation(api, headers, project, payload):
    response = api.post(versions_url(project), json=payload, headers=headers)
    assert_error(response, 422, "validation_error")


def test_list_versions_newest_first_with_pagination(api, headers, project):
    created = []
    for index in range(5):
        append_ok(api, headers, project["id"], 1, start=index)
        response = api.post(versions_url(project), json={"name": f"v{index}"}, headers=headers)
        created.append(response.json())

    seen, cursor = [], None
    while True:
        params = {"limit": 2, **({"cursor": cursor} if cursor else {})}
        body = api.get(versions_url(project), params=params, headers=headers).json()
        seen += body["items"]
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert [v["name"] for v in seen] == ["v4", "v3", "v2", "v1", "v0"]
    assert [v["sequence"] for v in seen] == [5, 4, 3, 2, 1]

    response = api.get(versions_url(project), params={"cursor": "nope"}, headers=headers)
    assert_error(response, 422, "invalid_cursor")
    response = api.get(versions_url(project), params={"limit": 500}, headers=headers)
    assert_error(response, 422, "validation_error")


def test_restore_version_appends_a_revert(api, headers, project):
    pid = project["id"]
    append_ok(api, headers, pid, 2)
    version = api.post(versions_url(project), json={"name": "Two"}, headers=headers).json()
    append_ok(api, headers, pid, 3, start=2)
    client_id = str(uuid.uuid4())
    url = f"{versions_url(project)}/{version['id']}/restore"

    response = api.post(
        url,
        json={"base_sequence": 5, "client_operation_id": client_id, "author_device": "iPad"},
        headers=headers,
    )
    assert response.status_code == 201
    operation = response.json()
    assert operation["type"] == "history.revert"
    assert operation["parameters"] == {"to_sequence": 2, "version_id": version["id"]}
    assert operation["sequence"] == 6
    assert operation["author_device"] == "iPad"
    # Nothing was removed from the history.
    items = api.get(f"{BASE}/{pid}/operations", headers=headers).json()["items"]
    assert [op["sequence"] for op in items] == [1, 2, 3, 4, 5, 6]

    # Retrying is idempotent.
    retry = api.post(
        url, json={"base_sequence": 5, "client_operation_id": client_id}, headers=headers
    )
    assert retry.status_code == 200
    assert retry.json() == operation
    assert api.get(f"{BASE}/{pid}", headers=headers).json()["head_sequence"] == 6


def test_restore_version_with_an_outdated_base(api, headers, project):
    append_ok(api, headers, project["id"], 1)
    version = api.post(versions_url(project), json={"name": "One"}, headers=headers).json()
    append_ok(api, headers, project["id"], 1, start=1)
    response = api.post(
        f"{versions_url(project)}/{version['id']}/restore",
        json={"base_sequence": 1, "client_operation_id": str(uuid.uuid4())},
        headers=headers,
    )
    assert assert_error(response, 409, "sequence_conflict")["head_sequence"] == 2


def test_restore_version_validation_and_not_found(api, headers, project):
    url = f"{versions_url(project)}/{uuid.uuid4()}/restore"
    body = {"base_sequence": 0, "client_operation_id": str(uuid.uuid4())}
    assert_error(api.post(url, json=body, headers=headers), 404, "not_found")
    version = api.post(versions_url(project), json={"name": "v"}, headers=headers).json()
    url = f"{versions_url(project)}/{version['id']}/restore"
    for bad in (
        {"base_sequence": -1, "client_operation_id": str(uuid.uuid4())},
        {"base_sequence": 0, "client_operation_id": "not-a-uuid"},
        {"base_sequence": 0},
    ):
        assert_error(api.post(url, json=bad, headers=headers), 422, "validation_error")


def test_a_version_of_another_project_is_not_found(api, headers, project):
    other = create_project(api, headers, name="Other")
    version = api.post(versions_url(other), json={"name": "v"}, headers=headers).json()
    url = f"{versions_url(project)}/{version['id']}"
    body = {"base_sequence": 0, "client_operation_id": str(uuid.uuid4())}
    assert_error(api.post(f"{url}/restore", json=body, headers=headers), 404, "not_found")
    assert_error(api.delete(url, headers=headers), 404, "not_found")


def test_delete_version_keeps_the_history(api, headers, project):
    append_ok(api, headers, project["id"], 2)
    version = api.post(versions_url(project), json={"name": "v"}, headers=headers).json()
    url = f"{versions_url(project)}/{version['id']}"

    assert api.delete(url, headers=headers).status_code == 204
    assert api.get(versions_url(project), headers=headers).json()["items"] == []
    assert_error(api.delete(url, headers=headers), 404, "not_found")
    assert len(api.get(f"{BASE}/{project['id']}/operations", headers=headers).json()["items"]) == 2
    assert append(api, headers, project["id"], 2).status_code == 201
