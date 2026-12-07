"""Undo and redo through the API: multi-step undo, redo, invalidation, version restore (PRJ-007)."""

import uuid

import pytest

from app.models.projects import ProjectOperation
from app.services.operations import effective_sequences
from tests.test_projects_support import BASE, append, append_ok, assert_error, create_project


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


@pytest.fixture
def project(api, headers):
    return create_project(api, headers)


def head(api, headers, project):
    return api.get(f"{BASE}/{project['id']}", headers=headers).json()["head_sequence"]


def history(api, headers, project, action, client_operation_id=None, base=None):
    return api.post(
        f"{BASE}/{project['id']}/operations/{action}",
        json={
            "base_sequence": head(api, headers, project) if base is None else base,
            "client_operation_id": client_operation_id or str(uuid.uuid4()),
        },
        headers=headers,
    )


def ok(response):
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["type"] == "history.revert"
    return body["parameters"]["to_sequence"]


def state(api, headers, project):
    """The effective edits of the project, resolved from the server's log."""
    items = api.get(f"{BASE}/{project['id']}/operations?limit=200", headers=headers).json()
    return effective_sequences(
        ProjectOperation(
            sequence=i["sequence"],
            type=i["type"],
            parameters=i["parameters"],
            client_operation_id=uuid.UUID(i["client_operation_id"]),
        )
        for i in items["items"]
    )


def test_multi_step_undo_walks_back_to_the_empty_state(api, headers, project):
    append_ok(api, headers, project["id"], 3)

    assert ok(history(api, headers, project, "undo")) == 2
    assert state(api, headers, project) == [1, 2]
    assert ok(history(api, headers, project, "undo")) == 1
    assert state(api, headers, project) == [1]
    assert ok(history(api, headers, project, "undo")) == 0
    assert state(api, headers, project) == []
    assert_error(history(api, headers, project, "undo"), 409, "nothing_to_undo")
    assert head(api, headers, project) == 6


def test_redo_reapplies_undone_states_in_order(api, headers, project):
    append_ok(api, headers, project["id"], 3)
    assert_error(history(api, headers, project, "redo"), 409, "nothing_to_redo")
    history(api, headers, project, "undo")
    history(api, headers, project, "undo")
    assert state(api, headers, project) == [1]

    assert ok(history(api, headers, project, "redo")) == 2
    assert state(api, headers, project) == [1, 2]
    assert ok(history(api, headers, project, "redo")) == 3
    assert state(api, headers, project) == [1, 2, 3]
    assert_error(history(api, headers, project, "redo"), 409, "nothing_to_redo")

    # Undo works again after a redo.
    assert ok(history(api, headers, project, "undo")) == 2
    assert state(api, headers, project) == [1, 2]


def test_a_new_edit_invalidates_redo(api, headers, project):
    append_ok(api, headers, project["id"], 2)
    history(api, headers, project, "undo")
    response = append(api, headers, project["id"], head(api, headers, project))
    assert response.status_code == 201
    new_edit = response.json()["sequence"]

    assert_error(history(api, headers, project, "redo"), 409, "nothing_to_redo")
    assert state(api, headers, project) == [1, new_edit]
    # Undo now removes the new edit, then the first one.
    assert ok(history(api, headers, project, "undo")) == new_edit - 1
    assert state(api, headers, project) == [1]
    assert ok(history(api, headers, project, "undo")) == 0
    assert state(api, headers, project) == []


def test_undo_after_a_version_restore(api, headers, project):
    pid = project["id"]
    append_ok(api, headers, pid, 1)
    version = api.post(f"{BASE}/{pid}/versions", json={"name": "one"}, headers=headers).json()
    append_ok(api, headers, pid, 3, start=1)
    history(api, headers, project, "undo")  # state [1, 2, 3]

    response = api.post(
        f"{BASE}/{pid}/versions/{version['id']}/restore",
        json={"base_sequence": 5, "client_operation_id": str(uuid.uuid4())},
        headers=headers,
    )
    assert response.json()["parameters"] == {"to_sequence": 1, "version_id": version["id"]}
    assert state(api, headers, project) == [1]
    # The restore replaced the undone state: no redo back to edit 4.
    assert_error(history(api, headers, project, "redo"), 409, "nothing_to_redo")

    # Undo continues from the restored state, and can be redone.
    assert ok(history(api, headers, project, "undo")) == 0
    assert state(api, headers, project) == []
    assert ok(history(api, headers, project, "redo")) == 1
    assert state(api, headers, project) == [1]


def test_a_restore_to_the_previous_state_clears_redo(api, headers, project):
    """A version restore landing on the state an undo would reach is still a restore."""
    pid = project["id"]
    append_ok(api, headers, pid, 1)
    version = api.post(f"{BASE}/{pid}/versions", json={"name": "one"}, headers=headers).json()
    append_ok(api, headers, pid, 1, start=1)
    api.post(
        f"{BASE}/{pid}/versions/{version['id']}/restore",
        json={"base_sequence": 2, "client_operation_id": str(uuid.uuid4())},
        headers=headers,
    )
    assert state(api, headers, project) == [1]
    assert_error(history(api, headers, project, "redo"), 409, "nothing_to_redo")
    # Undo continues from the restored state.
    assert ok(history(api, headers, project, "undo")) == 0
    assert state(api, headers, project) == []
    assert ok(history(api, headers, project, "redo")) == 1
    assert state(api, headers, project) == [1]


def test_a_restore_after_undos_clears_redo_even_on_an_undo_state(api, headers, project):
    pid = project["id"]
    version = api.post(f"{BASE}/{pid}/versions", json={"name": "empty"}, headers=headers).json()
    append_ok(api, headers, pid, 3)
    history(api, headers, project, "undo")
    history(api, headers, project, "undo")  # state [1], redo [2, 3]
    api.post(
        f"{BASE}/{pid}/versions/{version['id']}/restore",
        json={
            "base_sequence": head(api, headers, project),
            "client_operation_id": str(uuid.uuid4()),
        },
        headers=headers,
    )
    assert state(api, headers, project) == []
    assert_error(history(api, headers, project, "redo"), 409, "nothing_to_redo")
    assert_error(history(api, headers, project, "undo"), 409, "nothing_to_undo")


def test_a_restore_of_the_last_undone_state_clears_the_rest_of_redo(api, headers, project):
    pid = project["id"]
    append_ok(api, headers, pid, 2)
    version = api.post(f"{BASE}/{pid}/versions", json={"name": "two"}, headers=headers).json()
    append_ok(api, headers, pid, 1, start=2)
    history(api, headers, project, "undo")
    history(api, headers, project, "undo")  # state [1], redo [2, 3]
    api.post(
        f"{BASE}/{pid}/versions/{version['id']}/restore",
        json={
            "base_sequence": head(api, headers, project),
            "client_operation_id": str(uuid.uuid4()),
        },
        headers=headers,
    )
    assert state(api, headers, project) == [1, 2]
    assert_error(history(api, headers, project, "redo"), 409, "nothing_to_redo")


def test_redo_is_idempotent_and_checks_the_base(api, headers, project):
    append_ok(api, headers, project["id"], 2)
    history(api, headers, project, "undo")
    client_id = str(uuid.uuid4())

    error = assert_error(history(api, headers, project, "redo", base=1), 409, "sequence_conflict")
    assert error["head_sequence"] == 3
    first = history(api, headers, project, "redo", client_id, base=3)
    retry = history(api, headers, project, "redo", client_id, base=3)
    assert first.status_code == 201
    assert retry.status_code == 200
    assert retry.json() == first.json()
    assert head(api, headers, project) == 4


def test_undo_conflict_comes_before_nothing_to_undo(api, headers, project):
    append_ok(api, headers, project["id"], 1)
    history(api, headers, project, "undo")
    error = assert_error(history(api, headers, project, "undo", base=1), 409, "sequence_conflict")
    assert error["head_sequence"] == 2


def test_redo_validation(api, headers, project):
    url = f"{BASE}/{project['id']}/operations/redo"
    for body in (
        {},
        {"base_sequence": 0},
        {"base_sequence": -1, "client_operation_id": str(uuid.uuid4())},
        {"base_sequence": 0, "client_operation_id": "x"},
    ):
        assert_error(api.post(url, json=body, headers=headers), 422, "validation_error")
    url = f"{BASE}/{uuid.uuid4()}/operations/redo"
    body = {"base_sequence": 0, "client_operation_id": str(uuid.uuid4())}
    assert_error(api.post(url, json=body, headers=headers), 404, "not_found")
