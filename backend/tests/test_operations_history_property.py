"""Property-style check of history: random edits, undos, redos, versions and restores.

The server's state (resolved from its log, and its photo state) is compared at
every step with a small reference model of an editor:

* an edit appends to the state and clears redo;
* undo removes the last edit of the state (the state before it) and pushes the
  current state on the redo stack; nothing to undo at the empty state;
* redo pops the redo stack;
* restoring a named version sets the state of that version and clears redo,
  whatever state it lands on (including the one an undo would reach).
"""

from __future__ import annotations

import random
import uuid

import pytest

from app.models.projects import ProjectOperation
from app.services.operations import analyze_history
from tests.test_projects_support import BASE, assert_error, create_project


class Model:
    def __init__(self) -> None:
        self.state: tuple[int, ...] = ()
        self.redo: list[tuple[int, ...]] = []
        self.versions: dict[str, tuple[int, ...]] = {}

    def edit(self, value: int) -> None:
        self.state = (*self.state, value)
        self.redo.clear()

    def undo(self) -> bool:
        if not self.state:
            return False
        self.redo.append(self.state)
        self.state = self.state[:-1]
        return True

    def do_redo(self) -> bool:
        if not self.redo:
            return False
        self.state = self.redo.pop()
        return True

    def restore(self, version_id: str) -> None:
        self.state = self.versions[version_id]
        self.redo.clear()


def server_values(api, headers, pid) -> tuple[tuple[int, ...], bool]:
    items = []
    cursor = None
    while True:
        url = f"{BASE}/{pid}/operations?limit=200" + (f"&cursor={cursor}" if cursor else "")
        page = api.get(url, headers=headers).json()
        items += page["items"]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    log = [
        ProjectOperation(
            sequence=i["sequence"],
            type=i["type"],
            parameters=i["parameters"],
            client_operation_id=uuid.UUID(i["client_operation_id"]),
        )
        for i in items
    ]
    by_sequence = {op.sequence: op for op in log}
    history = analyze_history(log)
    values = tuple(int(by_sequence[s].parameters["exposure"]) for s in history.effective())
    return values, history.redo_target is not None


def run_scenario(api, headers, seed: int, steps: int) -> None:
    rng = random.Random(seed)  # noqa: S311 (reproducible test data)
    project = create_project(api, headers, name=f"seed {seed}")
    pid = project["id"]
    model = Model()
    head = 0
    next_value = 1

    def post(path, body):
        nonlocal head
        response = api.post(
            f"{BASE}/{pid}/{path}",
            json={**body, "base_sequence": head, "client_operation_id": str(uuid.uuid4())},
            headers=headers,
        )
        if response.status_code == 201:
            head += 1
        return response

    for step in range(steps):
        action = rng.choices(
            ["edit", "undo", "redo", "version", "restore"], weights=[4, 3, 3, 1, 2]
        )[0]
        if action == "edit":
            value = next_value % 5 + 1  # values repeat: equal contents, different edits
            next_value += 1
            response = post(
                "operations", {"type": "photo.adjust", "parameters": {"exposure": value}}
            )
            assert response.status_code == 201, response.text
            model.edit(value)
        elif action == "undo":
            response = post("operations/undo", {})
            if model.undo():
                assert response.status_code == 201, (seed, step, response.text)
            else:
                assert_error(response, 409, "nothing_to_undo")
        elif action == "redo":
            response = post("operations/redo", {})
            if model.do_redo():
                assert response.status_code == 201, (seed, step, response.text)
            else:
                assert_error(response, 409, "nothing_to_redo")
        elif action == "version":
            response = api.post(f"{BASE}/{pid}/versions", json={"name": "v"}, headers=headers)
            assert response.status_code == 201
            model.versions[response.json()["id"]] = model.state
        elif model.versions:
            version_id = rng.choice(sorted(model.versions))
            response = post(f"versions/{version_id}/restore", {})
            assert response.status_code == 201, response.text
            model.restore(version_id)

        values, can_redo = server_values(api, headers, pid)
        assert values == model.state, (seed, step, action)
        assert can_redo == bool(model.redo), (seed, step, action)

    # The photo state uses the same replay: its exposure is the last effective value.
    state = api.get(f"{BASE}/{pid}/photo-state", headers=headers).json()
    assert state["head_sequence"] == head
    assert state["adjust"]["exposure"] == (model.state[-1] if model.state else 0)


@pytest.mark.parametrize("seed", range(12))
def test_random_histories_match_the_reference_model(api, user_factory, auth_headers, seed):
    headers = auth_headers(user_factory())
    run_scenario(api, headers, seed, steps=40)


def test_restore_targets_that_equal_an_undo_or_a_redo(api, user_factory, auth_headers):
    """Seeds chosen so that restores land on undo and redo states are covered above; this one
    builds them deliberately."""
    headers = auth_headers(user_factory())
    project = create_project(api, headers)
    pid = project["id"]

    def call(path, base, body=None):
        response = api.post(
            f"{BASE}/{pid}/{path}",
            json={**(body or {}), "base_sequence": base, "client_operation_id": str(uuid.uuid4())},
            headers=headers,
        )
        return response

    empty = api.post(f"{BASE}/{pid}/versions", json={"name": "empty"}, headers=headers).json()
    for base, value in enumerate((1, 2)):
        response = call(
            "operations", base, {"type": "photo.adjust", "parameters": {"exposure": value}}
        )
        assert response.status_code == 201
    assert call("operations/undo", 2).status_code == 201  # state (1), redo [(1, 2)]
    one = api.post(f"{BASE}/{pid}/versions", json={"name": "one"}, headers=headers).json()
    assert call("operations/undo", 3).status_code == 201  # state (), redo [(1,2), (1,)]
    # Restore "one": the state a redo would reach. It is a restore: redo is cleared.
    assert call(f"versions/{one['id']}/restore", 4).status_code == 201
    assert server_values(api, headers, pid) == ((1,), False)
    # Restore "empty": the state an undo would reach. Still a restore.
    assert call(f"versions/{empty['id']}/restore", 5).status_code == 201
    assert server_values(api, headers, pid) == ((), False)
    assert_error(call("operations/redo", 6), 409, "nothing_to_redo")
