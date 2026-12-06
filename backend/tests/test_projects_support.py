"""Helpers shared by the projects and operations tests (no test here)."""

import uuid
from typing import Any

from fastapi.testclient import TestClient

BASE = "/api/v1/projects"


def create_project(
    api: TestClient, headers: dict[str, str], name: str = "Trip", kind: str = "photo"
) -> dict[str, Any]:
    response = api.post(BASE, json={"name": name, "kind": kind}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def append(
    api: TestClient,
    headers: dict[str, str],
    project_id: str,
    base_sequence: int,
    *,
    type: str = "photo.adjust_exposure",
    parameters: dict[str, Any] | None = None,
    client_operation_id: str | None = None,
    **extra: Any,
):
    return api.post(
        f"{BASE}/{project_id}/operations",
        json={
            "type": type,
            "parameters": {"ev": 0.5} if parameters is None else parameters,
            "base_sequence": base_sequence,
            "client_operation_id": client_operation_id or str(uuid.uuid4()),
            **extra,
        },
        headers=headers,
    )


def append_ok(
    api: TestClient, headers: dict[str, str], project_id: str, count: int, start: int = 0
) -> list[dict[str, Any]]:
    operations = []
    for index in range(count):
        response = append(api, headers, project_id, start + index, parameters={"step": index})
        assert response.status_code == 201, response.text
        operations.append(response.json())
    return operations


def assert_error(response, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status, response.text
    error = response.json()["error"]
    assert error["code"] == code
    assert isinstance(error["message"], str) and error["message"]
    return error
