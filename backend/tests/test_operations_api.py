"""Operations API: append-only log, idempotency, sequence conflicts, undo (PRJ-013)."""

import json
import uuid

import pytest

from app.schemas.operations import MAX_PARAMETERS_BYTES
from tests.test_projects_support import BASE, append, append_ok, assert_error, create_project


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


@pytest.fixture
def project(api, headers):
    return create_project(api, headers)


def get_project(api, headers, project):
    return api.get(f"{BASE}/{project['id']}", headers=headers).json()


def test_append_operation(api, headers, project):
    client_id = str(uuid.uuid4())
    parameters = {"ev": 0.7, "region": {"x": 1, "y": [1, 2]}, "label": "été"}
    response = append(
        api,
        headers,
        project["id"],
        0,
        parameters=parameters,
        client_operation_id=client_id,
        author_device="  iPhone 16  ",
    )

    assert response.status_code == 201
    operation = response.json()
    assert operation["sequence"] == 1
    assert operation["project_id"] == project["id"]
    assert operation["type"] == "photo.adjust_exposure"
    assert operation["parameters"] == parameters
    assert operation["client_operation_id"] == client_id
    assert operation["author_device"] == "iPhone 16"
    assert set(operation) == {
        "id",
        "project_id",
        "sequence",
        "type",
        "parameters",
        "client_operation_id",
        "author_device",
        "created_at",
    }

    after = get_project(api, headers, project)
    assert after["head_sequence"] == 1
    assert after["version"] == project["version"] + 1
    assert after["updated_at"] > project["updated_at"]


def test_sequences_are_contiguous(api, headers, project):
    operations = append_ok(api, headers, project["id"], 5)
    assert [op["sequence"] for op in operations] == [1, 2, 3, 4, 5]
    assert append(api, headers, project["id"], 5, author_device="").json()["author_device"] is None
    assert get_project(api, headers, project)["head_sequence"] == 6


def test_outdated_or_future_base_sequence_conflicts(api, headers, project):
    append_ok(api, headers, project["id"], 2)
    for base in (0, 1, 3, 10):
        error = assert_error(append(api, headers, project["id"], base), 409, "sequence_conflict")
        assert error["head_sequence"] == 2
    assert get_project(api, headers, project)["head_sequence"] == 2


def test_resending_the_same_client_operation_id_is_idempotent(api, headers, project):
    client_id = str(uuid.uuid4())
    first = append(api, headers, project["id"], 0, client_operation_id=client_id)
    assert first.status_code == 201
    append_ok(api, headers, project["id"], 1, start=1)

    # A retry (even with the base it was sent with, now outdated) returns the stored operation.
    retry = append(api, headers, project["id"], 0, client_operation_id=client_id)
    assert retry.status_code == 200
    assert retry.json() == first.json()
    after = get_project(api, headers, project)
    assert after["head_sequence"] == 2
    assert len(api.get(f"{BASE}/{project['id']}/operations", headers=headers).json()["items"]) == 2


def test_client_operation_ids_are_scoped_to_a_project(api, headers, project):
    other = create_project(api, headers, name="Other")
    client_id = str(uuid.uuid4())
    assert append(api, headers, project["id"], 0, client_operation_id=client_id).status_code == 201
    assert append(api, headers, other["id"], 0, client_operation_id=client_id).status_code == 201


@pytest.mark.parametrize(
    "type_",
    ["photo.adjust_exposure", "text.trim", "effects.fx.reverb_2", "historyx.revert", "a.b"],
)
def test_valid_operation_types(api, headers, project, type_):
    assert append(api, headers, project["id"], 0, type=type_).status_code == 201


@pytest.mark.parametrize("type_", ["history.revert", "history.anything"])
def test_history_types_are_reserved_for_the_server(api, headers, project, type_):
    response = append(api, headers, project["id"], 0, type=type_, parameters={"to_sequence": 0})
    assert_error(response, 422, "reserved_operation_type")
    assert get_project(api, headers, project)["head_sequence"] == 0


@pytest.mark.parametrize(
    "type_",
    [
        "photo",
        "Photo.crop",
        "photo.",
        ".crop",
        "photo..crop",
        "photo.Crop",
        "1photo.crop",
        "photo.crop-1",
        "photo crop.x",
        "photo.crop\n",
        "a." + "b" * 100,
        "",
    ],
)
def test_invalid_operation_types(api, headers, project, type_):
    response = append(api, headers, project["id"], 0, type=type_)
    assert_error(response, 422, "validation_error")


@pytest.mark.parametrize(
    "overrides",
    [
        {"parameters": [1, 2]},
        {"parameters": "text"},
        {"parameters": None},
        {"base_sequence": -1},
        {"base_sequence": "x"},
        {"client_operation_id": "abc"},
        {"author_device": "d" * 101},
        {"unexpected": True},
    ],
)
def test_invalid_operation_bodies(api, headers, project, overrides):
    body = {
        "type": "photo.crop",
        "parameters": {},
        "base_sequence": 0,
        "client_operation_id": str(uuid.uuid4()),
        **overrides,
    }
    response = api.post(f"{BASE}/{project['id']}/operations", json=body, headers=headers)
    assert_error(response, 422, "validation_error")
    assert get_project(api, headers, project)["head_sequence"] == 0


def test_missing_fields(api, headers, project):
    response = api.post(f"{BASE}/{project['id']}/operations", json={}, headers=headers)
    error = assert_error(response, 422, "validation_error")
    missing = {tuple(d["location"])[-1] for d in error["details"]}
    assert {"type", "parameters", "base_sequence", "client_operation_id"} <= missing


def test_parameters_size_limit(api, headers, project):
    def parameters_of_size(size):
        # {"d":"..."} is 8 bytes plus the string.
        return {"d": "x" * (size - 8)}

    exact = parameters_of_size(MAX_PARAMETERS_BYTES)
    assert len(json.dumps(exact, separators=(",", ":")).encode()) == MAX_PARAMETERS_BYTES
    assert append(api, headers, project["id"], 0, parameters=exact).status_code == 201
    too_big = parameters_of_size(MAX_PARAMETERS_BYTES + 1)
    assert_error(
        append(api, headers, project["id"], 1, parameters=too_big), 422, "validation_error"
    )
    # Multi-byte characters count in bytes.
    multibyte = {"d": "é" * (MAX_PARAMETERS_BYTES // 2)}
    assert_error(
        append(api, headers, project["id"], 1, parameters=multibyte), 422, "validation_error"
    )


def test_non_finite_numbers_are_rejected(api, headers, project):
    raw = (
        '{"type": "photo.crop", "parameters": {"x": NaN}, "base_sequence": 0, '
        f'"client_operation_id": "{uuid.uuid4()}"}}'
    )
    response = api.post(
        f"{BASE}/{project['id']}/operations",
        content=raw,
        headers={**headers, "Content-Type": "application/json"},
    )
    assert_error(response, 422, "validation_error")


def test_list_operations_with_after_sequence_and_cursor(api, headers, project):
    append_ok(api, headers, project["id"], 7)
    url = f"{BASE}/{project['id']}/operations"

    body = api.get(url, headers=headers).json()
    assert [op["sequence"] for op in body["items"]] == [1, 2, 3, 4, 5, 6, 7]
    assert body["next_cursor"] is None

    body = api.get(url, params={"after_sequence": 4}, headers=headers).json()
    assert [op["sequence"] for op in body["items"]] == [5, 6, 7]

    seen, cursor = [], None
    while True:
        params = {"limit": 3, "after_sequence": 1, **({"cursor": cursor} if cursor else {})}
        body = api.get(url, params=params, headers=headers).json()
        seen += [op["sequence"] for op in body["items"]]
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert seen == [2, 3, 4, 5, 6, 7]

    assert api.get(url, params={"after_sequence": 7}, headers=headers).json()["items"] == []
    for params in ({"after_sequence": -1}, {"limit": 0}, {"limit": 201}):
        assert_error(api.get(url, params=params, headers=headers), 422, "validation_error")
    for cursor in ("x", "eyJzIjoiMSJ9", "eyJzIjotMX0"):  # garbage, {"s":"1"}, {"s":-1}
        response = api.get(url, params={"cursor": cursor}, headers=headers)
        assert_error(response, 422, "invalid_cursor")


def test_unknown_project(api, headers):
    assert_error(append(api, headers, str(uuid.uuid4()), 0), 404, "not_found")
    url = f"{BASE}/{uuid.uuid4()}/operations"
    assert_error(api.get(url, headers=headers), 404, "not_found")


# --- Undo --------------------------------------------------------------------


def undo(api, headers, project, base_sequence, client_operation_id=None):
    return api.post(
        f"{BASE}/{project['id']}/operations/undo",
        json={
            "base_sequence": base_sequence,
            "client_operation_id": client_operation_id or str(uuid.uuid4()),
        },
        headers=headers,
    )


def test_undo_appends_a_revert_operation(api, headers, project):
    append_ok(api, headers, project["id"], 3)

    response = undo(api, headers, project, 3)
    assert response.status_code == 201
    operation = response.json()
    assert operation["type"] == "history.revert"
    assert operation["parameters"] == {"to_sequence": 2}
    assert operation["sequence"] == 4

    after = get_project(api, headers, project)
    assert after["head_sequence"] == 4
    items = api.get(f"{BASE}/{project['id']}/operations", headers=headers).json()["items"]
    assert [op["type"] for op in items[:3]] == ["photo.adjust_exposure"] * 3


def test_undo_conflicts_and_nothing_to_undo(api, headers, project):
    assert_error(undo(api, headers, project, 0), 409, "nothing_to_undo")
    append_ok(api, headers, project["id"], 2)
    assert (
        assert_error(undo(api, headers, project, 1), 409, "sequence_conflict")["head_sequence"] == 2
    )
    assert (
        assert_error(undo(api, headers, project, 0), 409, "sequence_conflict")["head_sequence"] == 2
    )
    assert get_project(api, headers, project)["head_sequence"] == 2


def test_undo_is_idempotent(api, headers, project):
    append_ok(api, headers, project["id"], 1)
    client_id = str(uuid.uuid4())
    first = undo(api, headers, project, 1, client_id)
    retry = undo(api, headers, project, 1, client_id)
    assert first.status_code == 201
    assert retry.status_code == 200
    assert retry.json() == first.json()
    assert get_project(api, headers, project)["head_sequence"] == 2


def test_undo_validation(api, headers, project):
    url = f"{BASE}/{project['id']}/operations/undo"
    for body in (
        {},
        {"base_sequence": 0},
        {"base_sequence": -1, "client_operation_id": str(uuid.uuid4())},
    ):
        assert_error(api.post(url, json=body, headers=headers), 422, "validation_error")
