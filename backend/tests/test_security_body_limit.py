"""The 1 MiB JSON body limit on every real operation that takes a JSON body (SEC, DEC D6).

The operations are read from the application's OpenAPI document, so a new endpoint
is covered automatically. Each must answer 413 request_too_large, with the
ErrorResponse shape and the security headers, before authentication, validation or
any database work: for a declared Content-Length above the limit and for a chunked
body that passes it. The signed media upload (application/octet-stream, streamed by
its route) is not limited here. tests/test_load_large_uploads.py repeats the checks
with raw sockets on a real uvicorn server (RUN_LARGE_TESTS=1).
"""

from __future__ import annotations

import re
import uuid

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.security import API_SECURITY_HEADERS
from app.main import create_app
from tests.conftest import FRONTEND_ORIGIN, make_settings

LIMIT = 1024**2
METHODS = {"post", "put", "patch", "delete"}


def json_body_operations() -> list[tuple[str, str]]:
    document = create_app(make_settings()).openapi()
    found = []
    for path, item in document["paths"].items():
        for method, operation in item.items():
            if method not in METHODS:
                continue
            body = operation.get("requestBody", {}).get("content", {})
            if "application/json" in body:
                found.append((method.upper(), path))
    return sorted(found, key=lambda item: (item[1], item[0]))


OPERATIONS = json_body_operations()


def concrete(path: str) -> str:
    return re.sub(r"{\w+}", lambda _: str(uuid.uuid4()), path)


def assert_413(response) -> None:
    assert response.status_code == 413, response.text
    assert response.json() == {
        "error": {
            "code": "request_too_large",
            "message": "Le corps de la requête est trop volumineux.",
        }
    }
    for name, value in API_SECURITY_HEADERS.items():
        assert response.headers[name] == value, name
    assert response.headers["access-control-allow-origin"] == FRONTEND_ORIGIN


def test_json_operations_were_discovered() -> None:
    paths = set(OPERATIONS)
    assert ("POST", "/api/v1/auth/sessions") in paths
    assert ("POST", "/api/v1/projects") in paths
    assert ("POST", "/api/v1/media") in paths
    assert len(OPERATIONS) >= 15
    # The streamed upload takes octet-stream only, so it is never JSON-limited.
    assert not any(path.endswith("/content") for _, path in OPERATIONS)


@pytest.fixture(scope="module")
def client() -> TestClient:
    # No database: a 503 or 401 instead of 413 would show the body was read first.
    return TestClient(create_app(make_settings()))


@pytest.mark.parametrize(("method", "path"), OPERATIONS, ids=[f"{m} {p}" for m, p in OPERATIONS])
def test_declared_oversized_json_answers_413_before_anything_else(
    client: TestClient, method: str, path: str
) -> None:
    body = b'{"name": "' + b"a" * LIMIT + b'"}'
    response = client.request(
        method,
        concrete(path),
        content=body,
        headers={"Content-Type": "application/json", "Origin": FRONTEND_ORIGIN},
    )
    assert_413(response)


@pytest.mark.parametrize(("method", "path"), OPERATIONS, ids=[f"{m} {p}" for m, p in OPERATIONS])
def test_chunked_oversized_json_answers_413(client: TestClient, method: str, path: str) -> None:
    def chunks():
        yield b'{"name": "'
        for _ in range(17):
            yield b"a" * (64 * 1024)
        yield b'"}'

    response = client.request(
        method,
        concrete(path),
        content=chunks(),
        headers={
            "Content-Type": "application/json",
            "Origin": FRONTEND_ORIGIN,
            "Authorization": "Bearer not-a-real-token",
        },
    )
    assert_413(response)


def test_json_at_the_limit_is_read(app: FastAPI, api: TestClient) -> None:
    body = b'{"email": "' + b"a" * (LIMIT - 40) + b'", "password": "x"}'
    assert len(body) <= LIMIT
    response = api.post(
        "/api/v1/auth/sessions", content=body, headers={"Content-Type": "application/json"}
    )
    # Read and validated (422), not refused as too large.
    assert response.status_code == 422, response.text
