"""Reference semantics of history.revert (undo and version restore never rewrite history)."""

import uuid

import pytest

from app.models.projects import ProjectOperation
from app.services.operations import effective_sequences
from tests.test_projects_support import BASE, append_ok, create_project


def op(sequence, type_="photo.crop", **parameters):
    return ProjectOperation(
        sequence=sequence, type=type_, parameters=parameters, client_operation_id=uuid.uuid4()
    )


def revert(sequence, to_sequence):
    return op(sequence, "history.revert", to_sequence=to_sequence)


def test_plain_operations_accumulate():
    assert effective_sequences([]) == []
    assert effective_sequences([op(1), op(2), op(3)]) == [1, 2, 3]


def test_revert_returns_to_an_earlier_state_and_edits_continue():
    log = [op(1), op(2), op(3), revert(4, 1), op(5)]
    assert effective_sequences(log) == [1, 5]


def test_undo_of_an_undo_restores_the_undone_edit():
    # Undo (to head - 1) twice in a row: the second reverts to the state before the first.
    assert effective_sequences([op(1), op(2), revert(3, 2 - 1), revert(4, 3 - 1)]) == [1, 2]


def test_revert_to_the_empty_state():
    assert effective_sequences([op(1), op(2), revert(3, 0)]) == []


@pytest.mark.parametrize(
    "log",
    [
        [op(2)],
        [op(1), op(1)],
        [op(1), revert(2, 2)],
        [op(1), revert(2, -1)],
        [op(1), op(2, "history.revert")],
    ],
)
def test_invalid_logs_are_rejected(log):
    with pytest.raises(ValueError):
        effective_sequences(log)


def test_server_log_after_undo_and_restore_resolves_as_expected(
    api, user_factory, auth_headers, db_session
):
    headers = auth_headers(user_factory())
    project = create_project(api, headers)
    pid = project["id"]
    append_ok(api, headers, pid, 2)
    version = api.post(f"{BASE}/{pid}/versions", json={"name": "two"}, headers=headers).json()
    append_ok(api, headers, pid, 1, start=2)
    api.post(
        f"{BASE}/{pid}/operations/undo",
        json={"base_sequence": 3, "client_operation_id": str(uuid.uuid4())},
        headers=headers,
    )
    append_ok(api, headers, pid, 1, start=4)
    api.post(
        f"{BASE}/{pid}/versions/{version['id']}/restore",
        json={"base_sequence": 5, "client_operation_id": str(uuid.uuid4())},
        headers=headers,
    )

    items = api.get(f"{BASE}/{pid}/operations", headers=headers).json()["items"]
    log = [
        ProjectOperation(
            sequence=i["sequence"],
            type=i["type"],
            parameters=i["parameters"],
            client_operation_id=uuid.UUID(i["client_operation_id"]),
        )
        for i in items
    ]
    # 1, 2, 3; undo -> state of 2; 5 on top; restore "two" -> state of 2.
    assert [i["sequence"] for i in items] == [1, 2, 3, 4, 5, 6]
    assert effective_sequences(log[:4]) == [1, 2]
    assert effective_sequences(log[:5]) == [1, 2, 5]
    assert effective_sequences(log) == [1, 2]
