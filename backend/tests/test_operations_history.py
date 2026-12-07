"""Reference semantics of history.revert (undo and version restore never rewrite history)."""

import uuid

import pytest

from app.models.projects import ProjectOperation
from app.services.operations import analyze_history, effective_sequences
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


def test_undo_targets_walk_back_and_redo_targets_walk_forward():
    log = [op(1), op(2), op(3)]
    history = analyze_history(log)
    assert (history.undo_target, history.redo_target) == (2, None)
    log.append(revert(4, 2))  # undo 3
    history = analyze_history(log)
    assert history.effective() == [1, 2]
    assert (history.undo_target, history.redo_target) == (1, 3)
    log.append(revert(5, 1))  # undo 2
    history = analyze_history(log)
    assert history.effective() == [1]
    assert (history.undo_target, history.redo_target) == (0, 2)
    log.append(revert(6, 2))  # redo 2
    history = analyze_history(log)
    assert history.effective() == [1, 2]
    assert (history.undo_target, history.redo_target) == (1, 3)
    log.append(op(7))  # a new edit: nothing to redo any more
    history = analyze_history(log)
    assert history.effective() == [1, 2, 7]
    assert (history.undo_target, history.redo_target) == (6, None)


def test_undo_of_everything_and_a_version_restore_clears_redo():
    history = analyze_history([op(1), revert(2, 0)])
    assert history.effective() == []
    assert (history.undo_target, history.redo_target) == (None, 1)
    # Restoring an unrelated state (a version) is not a redo: redo is cleared.
    history = analyze_history([op(1), op(2), op(3), revert(4, 2), revert(5, 1), revert(6, 3)])
    assert history.effective() == [1, 2, 3]
    assert history.redo_target is None
    assert history.undo_target == 2


def test_a_revert_to_the_current_state_changes_nothing():
    history = analyze_history([op(1), op(2), revert(3, 1), revert(4, 3)])
    assert history.effective() == [1]
    assert history.redo_target == 2


def test_revert_to_the_empty_state():
    assert effective_sequences([op(1), op(2), revert(3, 0)]) == []


@pytest.mark.parametrize(
    "log",
    [
        [op(2)],
        [op(1), op(1)],
        [op(1), revert(2, 2)],
        [op(1), revert(2, -1)],
        [op(1), revert(2, True)],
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


def restore(sequence, to_sequence):
    return op(sequence, "history.revert", to_sequence=to_sequence, version_id=str(uuid.uuid4()))


def test_a_restore_with_a_version_id_always_clears_redo():
    # Lands on the state before the tip (what an undo would do): not an undo.
    history = analyze_history([op(1), op(2), restore(3, 1)])
    assert history.effective() == [1]
    assert (history.undo_target, history.redo_target) == (0, None)
    # Lands on the most recently undone state (what a redo would do): not a redo.
    history = analyze_history([op(1), op(2), revert(3, 1), revert(4, 0), restore(5, 1)])
    assert history.effective() == [1]
    assert history.redo_target is None
    # Lands on the current state: redo is cleared too.
    history = analyze_history([op(1), op(2), revert(3, 1), restore(4, 3)])
    assert history.effective() == [1]
    assert history.redo_target is None


def test_legacy_restores_without_version_id_keep_their_classification():
    history = analyze_history([op(1), op(2), revert(3, 1)])
    assert history.redo_target == 2
