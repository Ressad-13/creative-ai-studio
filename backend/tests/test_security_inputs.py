"""Hostile inputs across the API (SEC): every answer is a clean 2xx or 4xx.

Error bodies always follow ErrorResponse and never leak internals (stack traces,
SQL, driver or file names); hostile strings are stored literally, never executed;
API responses carry the security headers.
"""

from __future__ import annotations

import base64
import hashlib
import json
import re
import uuid
from urllib.parse import quote, urlsplit

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.security import API_SECURITY_HEADERS
from tests.conftest import POSTGRES_URL

ON_POSTGRES = POSTGRES_URL is not None

LEAK_MARKERS = re.compile(
    r"Traceback|File \"|line \d+|sqlalchemy|psycopg|sqlite|postgres|SELECT |INSERT |UPDATE "
    r"|DELETE FROM|/home/|/tmp/|backend/app|\.py\b|Exception|Error\(|0x[0-9a-f]{6,}",
    re.IGNORECASE,
)

SQL_INJECTIONS = [
    "'; DROP TABLE projects; --",
    '" OR "1"="1',
    "' OR 1=1 --",
    "Robert'); DELETE FROM users; --",
    "1; UPDATE media SET owner_id = NULL",
    "%' UNION SELECT password_hash FROM password_credentials --",
]
HOSTILE_UNICODE = [
    "Café crème",
    "Photos d'été 2026",
    "日本の旅行",
    "رحلة إلى مراكش",
    "é́́ combining",
    "‮RTL override‬",
    "zero​width﻿",
    "emoji \U0001f3d4️\U0001f30a",
    "tab\tand\u0007bell",
]
TRAVERSALS = ["../../etc/passwd", "..\\..\\windows\\win.ini", "/etc/shadow", "....//....//x"]


# --- Helpers ---------------------------------------------------------------------------


def assert_safe_error(response, status: int | None = None, code: str | None = None) -> dict:
    """ErrorResponse shape, no internal details, security headers."""
    assert response.status_code < 500, (response.status_code, response.text)
    assert response.status_code >= 400, response.text
    if status is not None:
        assert response.status_code == status, response.text
    assert response.headers["content-type"].startswith("application/json")
    body = response.json()
    assert set(body) == {"error"}, body
    error = body["error"]
    assert isinstance(error["code"], str) and re.fullmatch(r"[a-z][a-z0-9_]*", error["code"])
    assert isinstance(error["message"], str) and error["message"]
    for detail in error.get("details") or []:
        assert set(detail) == {"location", "message"}, detail
    assert not LEAK_MARKERS.search(error["message"]), error
    assert not LEAK_MARKERS.search(json.dumps(error.get("details") or [])), error
    if code is not None:
        assert error["code"] == code, error
    assert_security_headers(response)
    return error


def assert_security_headers(response) -> None:
    for name, value in API_SECURITY_HEADERS.items():
        assert response.headers.get(name) == value, (name, response.headers)


def local(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.path}?{parts.query}"


def b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


@pytest.fixture
def headers(user_factory, auth_headers) -> dict[str, str]:
    return auth_headers(user_factory())


@pytest.fixture
def client(app: FastAPI) -> TestClient:
    # Unhandled exceptions become the generic 500 instead of failing in the client.
    return TestClient(app, raise_server_exceptions=False)


@pytest.fixture
def project(client, headers) -> dict:
    response = client.post("/api/v1/projects", json={"name": "P", "kind": "photo"}, headers=headers)
    assert response.status_code == 201
    return response.json()


def new_media(client, headers, data: bytes = b"\x89PNG\r\n\x1a\n" + bytes(56), **fields):
    body = {
        "filename": "photo.png",
        "content_type": "image/png",
        "size_bytes": len(data),
        "checksum_sha256": hashlib.sha256(data).hexdigest(),
        **fields,
    }
    return client.post("/api/v1/media", json=body, headers=headers)


def operation(base_sequence: int = 0, **fields) -> dict:
    return {
        "type": "photo.adjust_exposure",
        "parameters": {"ev": 1},
        "base_sequence": base_sequence,
        "client_operation_id": str(uuid.uuid4()),
        **fields,
    }


def api_operations(app: FastAPI):
    for path, item in app.openapi()["paths"].items():
        if path.startswith("/api/v1/"):
            for method, op in item.items():
                yield method.upper(), path, op


# --- Oversized bodies and long strings ---------------------------------------------------


def test_oversized_json_bodies_are_refused_cleanly(client, headers, project) -> None:
    big = "a" * (8 * 1024 * 1024)
    pid = project["id"]
    cases = [
        ("POST", "/api/v1/projects", {"name": big, "kind": "photo"}, headers),
        ("POST", f"/api/v1/projects/{pid}/operations", operation(parameters={"x": big}), headers),
        ("POST", f"/api/v1/projects/{pid}/versions", {"name": big}, headers),
        ("PATCH", "/api/v1/accounts/me", {"display_name": big}, headers),
        ("POST", "/api/v1/accounts", {"email": "a@example.com", "password": big}, {}),
        ("POST", "/api/v1/auth/sessions", {"email": big, "password": "x"}, {}),
        ("POST", "/api/v1/auth/refresh", {"refresh_token": big}, {}),
    ]
    for method, path, body, extra in cases:
        response = client.request(method, path, json=body, headers=extra)
        assert response.status_code in (413, 422), (path, response.status_code)
        assert_safe_error(response)
    # Many keys, each small: still bounded by the 64 KiB parameters limit.
    many = {f"k{i}": i for i in range(50_000)}
    response = client.post(
        f"/api/v1/projects/{pid}/operations", json=operation(parameters=many), headers=headers
    )
    assert_safe_error(response, 422, "validation_error")
    assert client.get(f"/api/v1/projects/{pid}", headers=headers).json()["head_sequence"] == 0


@pytest.mark.parametrize(
    ("field", "limit"),
    [("project", 200), ("version", 200), ("display_name", 100), ("author_device", 100)],
)
def test_too_long_strings_are_422(client, headers, project, field, limit) -> None:
    pid = project["id"]
    text = "x" * (limit + 1)
    if field == "project":
        response = client.post(
            "/api/v1/projects", json={"name": text, "kind": "photo"}, headers=headers
        )
    elif field == "version":
        response = client.post(
            f"/api/v1/projects/{pid}/versions", json={"name": text}, headers=headers
        )
    elif field == "display_name":
        response = client.patch("/api/v1/accounts/me", json={"display_name": text}, headers=headers)
    else:
        response = client.post(
            f"/api/v1/projects/{pid}/operations",
            json=operation(author_device=text),
            headers=headers,
        )
    assert_safe_error(response, 422, "validation_error")


def test_long_filename_and_operation_type_are_bounded(client, headers) -> None:
    assert_safe_error(new_media(client, headers, filename="a" * 1025), 422, "validation_error")
    # Within the request limit, the stored name is cut to 255 characters, extension kept.
    response = new_media(client, headers, filename="b" * 1000 + ".png")
    assert response.status_code == 201, response.text
    name = response.json()["media"]["filename"]
    assert len(name) == 255 and name.endswith(".png")


# --- Unicode, control characters, traversal in names ------------------------------------


@pytest.mark.parametrize("name", HOSTILE_UNICODE)
def test_unicode_names_round_trip_exactly(client, headers, name) -> None:
    response = client.post(
        "/api/v1/projects", json={"name": name, "kind": "photo"}, headers=headers
    )
    assert response.status_code == 201, response.text
    project_id = response.json()["id"]
    assert (
        client.get(f"/api/v1/projects/{project_id}", headers=headers).json()["name"] == name.strip()
    )
    response = client.post(
        f"/api/v1/projects/{project_id}/versions", json={"name": name}, headers=headers
    )
    assert response.status_code == 201 and response.json()["name"] == name.strip()


NUL_CASES = [
    "project name",
    "project rename",
    "version name",
    "display name",
    "operation parameter value",
    "operation parameter key",
    "author device",
    "sign-in email",
]


@pytest.mark.parametrize(
    "case",
    [
        pytest.param(
            case,
            marks=pytest.mark.xfail(
                ON_POSTGRES,
                strict=True,
                reason=(
                    "BUG: a NUL character (U+0000) in a JSON string reaches PostgreSQL, which "
                    "refuses it (psycopg DataError), and the API answers 500 internal_error "
                    "instead of 422; SQLite stores it"
                ),
            ),
        )
        for case in NUL_CASES
    ],
)
def test_nul_characters_never_cause_a_server_error(client, headers, project, case) -> None:
    pid = project["id"]
    value = "a\x00b"
    if case == "project name":
        response = client.post(
            "/api/v1/projects", json={"name": value, "kind": "photo"}, headers=headers
        )
    elif case == "project rename":
        response = client.patch(f"/api/v1/projects/{pid}", json={"name": value}, headers=headers)
    elif case == "version name":
        response = client.post(
            f"/api/v1/projects/{pid}/versions", json={"name": value}, headers=headers
        )
    elif case == "display name":
        response = client.patch(
            "/api/v1/accounts/me", json={"display_name": value}, headers=headers
        )
    elif case == "operation parameter value":
        response = client.post(
            f"/api/v1/projects/{pid}/operations",
            json=operation(parameters={"k": value}),
            headers=headers,
        )
    elif case == "operation parameter key":
        response = client.post(
            f"/api/v1/projects/{pid}/operations",
            json=operation(parameters={value: 1}),
            headers=headers,
        )
    elif case == "author device":
        response = client.post(
            f"/api/v1/projects/{pid}/operations",
            json=operation(author_device=value),
            headers=headers,
        )
    else:
        response = client.post(
            "/api/v1/auth/sessions", json={"email": f"{value}@example.com", "password": "x" * 12}
        )
    # Refused (4xx) or stored (2xx) are both acceptable; a server error is not.
    if response.status_code >= 400:
        assert_safe_error(response)
    else:
        assert response.status_code < 300 and response.json()


@pytest.mark.parametrize(
    "name", TRAVERSALS + ["a\r\nSet-Cookie: x=1.png", "\x00\x01.png", "...", ".."]
)
def test_filenames_are_sanitized(client, headers, name) -> None:
    data = b"\x89PNG\r\n\x1a\n" + bytes(56)
    response = new_media(client, headers, data, filename=name)
    assert response.status_code == 201, response.text
    created = response.json()
    stored = created["media"]["filename"]
    assert "/" not in stored and "\\" not in stored
    assert not re.search(r"[\x00-\x1f\x7f]", stored)
    assert not stored.startswith(".")
    assert stored
    # The storage key is server-generated: the upload lands inside the media folder.
    assert client.put(local(created["upload"]["url"]), content=data).status_code == 200
    media_id = created["media"]["id"]
    assert client.post(f"/api/v1/media/{media_id}/complete", headers=headers).status_code == 202
    link = client.get(f"/api/v1/media/{media_id}/download", headers=headers).json()["url"]
    response = client.get(local(link))
    assert response.status_code == 200 and response.content == data
    disposition = response.headers["content-disposition"]
    assert disposition.startswith("attachment;")
    assert "\r" not in disposition and "\n" not in disposition
    assert "set-cookie" not in {k.lower() for k in response.headers}


# --- Identifiers -------------------------------------------------------------------------

BAD_IDS = [
    "not-a-uuid",
    "1",
    "-1",
    "' OR '1'='1",
    "00000000-0000-0000-0000-00000000000g",
    "%00",
    "%2e%2e%2f%2e%2e%2fetc%2fpasswd",
    "..%5c..%5cwin.ini",
    "a" * 300,
    "١٢٣",
]


def test_malformed_ids_in_every_path_are_rejected(app, client, headers) -> None:
    checked = 0
    for method, path, _ in api_operations(app):
        names = re.findall(r"{(\w+)}", path)
        if not names:
            continue
        for bad in BAD_IDS:
            url = path
            for name in names:
                url = url.replace(f"{{{name}}}", quote(bad, safe="%"))
            response = client.request(
                method, url + "?expires=1&signature=00", headers=headers, json={}
            )
            assert response.status_code in (404, 422), (method, url, response.text)
            assert_safe_error(response)
            checked += 1
    assert checked > 200


@pytest.mark.parametrize("path", ["/api/v1/projects/../accounts/me", "/api/v1/media/..%2F..%2Fetc"])
def test_traversal_in_paths_does_not_escape(client, headers, path) -> None:
    response = client.get(path, headers=headers)
    if response.status_code == 200:  # normalized by the client to a real route
        assert "email" in response.json()
    else:
        assert_safe_error(response)


# --- Pagination ----------------------------------------------------------------------------


def list_paths(app, project_id):
    for method, path, op in api_operations(app):
        params = {p["name"] for p in op.get("parameters", []) if p["in"] == "query"}
        if method == "GET" and {"limit", "cursor"} <= params:
            yield path.replace("{project_id}", project_id)


@pytest.mark.parametrize("limit", ["-1", "0", "201", "10" * 20, "abc", "1.5", "", "1e3", "١"])
def test_invalid_limits_are_422(app, client, headers, project, limit) -> None:
    paths = list(list_paths(app, project["id"]))
    assert len(paths) >= 4
    for path in paths:
        response = client.get(path, params={"limit": limit}, headers=headers)
        assert_safe_error(response, 422, "validation_error")


BAD_CURSORS = [
    "%%%",
    "AAAA",
    "x" * 513,
    b64(b"\x00\xff\xfe"),
    b64(b"null"),
    b64(b"[1,2]"),
    b64(b'"s"'),
    b64(b"{}"),
    b64(b'{"s": -1}'),
    b64(b'{"s": "1"}'),
    b64(b'{"s": true}'),
    b64(b'{"s": 1.5}'),
    b64(b'{"t": "yesterday", "id": "x"}'),
    b64(b'{"t": "2026-01-01T00:00:00", "id": "00000000-0000-0000-0000-000000000000"}'),
    b64(b"2026-01-01T00:00:00|not-a-uuid"),
    b64(b"' OR 1=1 --|' OR 1=1 --"),
    b64(b"[" * 300 + b"]" * 300),
]


def test_malformed_cursors_are_422(app, client, headers, project) -> None:
    for path in list_paths(app, project["id"]):
        for cursor in BAD_CURSORS:
            response = client.get(path, params={"cursor": cursor}, headers=headers)
            assert response.status_code == 422, (path, cursor, response.text)
            assert_safe_error(response)
            assert response.json()["error"]["code"] in ("invalid_cursor", "validation_error")


HUGE = [
    pytest.param(
        2**31,
        marks=pytest.mark.xfail(
            ON_POSTGRES,
            strict=True,
            reason=(
                "BUG: after_sequence (and the operations cursor) above the INTEGER range of "
                "project_operations.sequence (2**31 - 1 on PostgreSQL) answers 500 instead of "
                "422 or an empty page"
            ),
        ),
    ),
    pytest.param(
        2**63,
        marks=pytest.mark.xfail(
            strict=True,
            reason=(
                "BUG: after_sequence (and the operations cursor) of 2**63 or more answers 500 "
                "(OverflowError on SQLite, NumericValueOutOfRange on PostgreSQL)"
            ),
        ),
    ),
]


@pytest.mark.parametrize("value", HUGE)
def test_huge_after_sequence_is_handled(client, headers, project, value) -> None:
    path = f"/api/v1/projects/{project['id']}/operations"
    for params in ({"after_sequence": value}, {"cursor": b64(json.dumps({"s": value}).encode())}):
        response = client.get(path, params=params, headers=headers)
        if response.status_code == 200:
            assert response.json() == {"items": [], "next_cursor": None}
        else:
            assert_safe_error(response, 422)


def test_huge_and_negative_numbers_in_bodies(client, headers, project) -> None:
    pid = project["id"]
    for value in (-1, 2**31, 2**63, 10**40):
        response = client.post(
            f"/api/v1/projects/{pid}/operations", json=operation(value), headers=headers
        )
        assert response.status_code in (409, 422), (value, response.text)
        assert_safe_error(response)
    for size in (0, -5, 2**63, 10**40):
        response = new_media(client, headers, size_bytes=size)
        assert response.status_code in (413, 422), (size, response.text)
        assert_safe_error(response)
    response = client.get(f"/api/v1/projects/{pid}/operations?after_sequence=-1", headers=headers)
    assert_safe_error(response, 422, "validation_error")


# --- If-Match and Content-Range ------------------------------------------------------------

IF_MATCH_GARBAGE = ["abc", "*", "-1", "1.0", "0x1", "W/abc", '"', "", " ", "1, 2", "²", "١"]


def test_if_match_garbage_never_changes_anything(client, headers, project) -> None:
    pid = project["id"]
    media_id = new_media(client, headers).json()["media"]["id"]
    for value in IF_MATCH_GARBAGE:
        raw = value.encode()
        cases = [
            ("PATCH", f"/api/v1/projects/{pid}", {"name": "renamed"}),
            ("DELETE", f"/api/v1/projects/{pid}", None),
            ("PATCH", "/api/v1/accounts/me", {"display_name": "renamed"}),
            ("DELETE", f"/api/v1/media/{media_id}", None),
        ]
        for method, path, body in cases:
            response = client.request(method, path, json=body, headers={**headers, "If-Match": raw})
            assert response.status_code in (409, 422), (value, method, path, response.text)
            assert_safe_error(response)
    assert client.get(f"/api/v1/projects/{pid}", headers=headers).json()["version"] == 1
    assert client.get(f"/api/v1/projects/{pid}", headers=headers).json()["deleted_at"] is None
    assert client.get("/api/v1/accounts/me", headers=headers).json()["display_name"] == ""
    assert client.get(f"/api/v1/media/{media_id}", headers=headers).status_code == 200


CONTENT_RANGE_GARBAGE = [
    "garbage",
    "bytes",
    "bytes=0-63/64",
    "bytes 0-63",
    "bytes -1-63/64",
    "bytes 63-0/64",
    "bytes a-b/64",
    "bytes 0-63/abc",
    "items 0-63/64",
    "bytes 0-63/64, bytes 0-1/64",
    "bytes 0-99999999999999999999999/64",
    "bytes 0-63/99999999999999999999999",
    "bytes 0-63/63",
    "bytes 0-63/65",
    "bytes 0-1/64",  # shorter than the body
    "bytes ١-٦٣/٦٤",
]


@pytest.mark.parametrize("value", CONTENT_RANGE_GARBAGE)
def test_content_range_garbage_writes_nothing(client, headers, value) -> None:
    data = b"\x89PNG\r\n\x1a\n" + bytes(56)
    created = new_media(client, headers, data).json()
    media_id = created["media"]["id"]
    response = client.put(
        local(created["upload"]["url"]), content=data, headers={"Content-Range": value.encode()}
    )
    assert response.status_code in (400, 413), (value, response.text)
    error = assert_safe_error(response)
    assert error["code"] in ("invalid_content_range", "file_too_large")
    status = client.get(f"/api/v1/media/{media_id}/upload-status", headers=headers).json()
    # Nothing beyond what the header allowed was kept, and never more than the file.
    assert status["received_bytes"] <= 2
    response = client.post(f"/api/v1/media/{media_id}/complete", headers=headers)
    assert_safe_error(response, 409, "upload_incomplete")


def test_range_header_garbage_on_download(client, headers) -> None:
    data = b"\x89PNG\r\n\x1a\n" + bytes(56)
    created = new_media(client, headers, data).json()
    assert client.put(local(created["upload"]["url"]), content=data).status_code == 200
    media_id = created["media"]["id"]
    assert client.post(f"/api/v1/media/{media_id}/complete", headers=headers).status_code == 202
    url = local(client.get(f"/api/v1/media/{media_id}/download", headers=headers).json()["url"])
    for value in ["garbage", "bytes=a-b", "bytes=0-1,2-3", "items=0-1", "bytes=-", "bytes=--1"]:
        response = client.get(url, headers={"Range": value})
        assert response.status_code == 200 and response.content == data, value
    for value in ["bytes=64-", "bytes=10-5", "bytes=99999999999999999999-", "bytes=-0"]:
        response = client.get(url, headers={"Range": value})
        assert_safe_error(response, 416)
        assert response.headers["content-range"] == "bytes */64"


# --- SQL-injection-like strings ---------------------------------------------------------------


@pytest.mark.parametrize("text", SQL_INJECTIONS)
def test_sql_like_strings_are_stored_literally(client, headers, text) -> None:
    response = client.post(
        "/api/v1/projects", json={"name": text, "kind": "photo"}, headers=headers
    )
    assert response.status_code == 201, response.text
    pid = response.json()["id"]
    assert response.json()["name"] == text
    response = client.post(
        f"/api/v1/projects/{pid}/operations",
        json=operation(parameters={text: text}, author_device=text),
        headers=headers,
    )
    assert response.status_code == 201, response.text
    assert response.json()["parameters"] == {text: text}
    assert response.json()["author_device"] == text
    response = client.post(f"/api/v1/projects/{pid}/versions", json={"name": text}, headers=headers)
    assert response.status_code == 201 and response.json()["name"] == text
    response = client.patch("/api/v1/accounts/me", json={"display_name": text}, headers=headers)
    assert response.status_code == 200 and response.json()["display_name"] == text
    response = new_media(client, headers, filename=text + ".png")
    assert response.status_code == 201
    assert response.json()["media"]["filename"] == (text + ".png").split("/")[-1]

    # Read back through the lists: the tables are intact and the values unchanged.
    items = client.get("/api/v1/projects", headers=headers).json()["items"]
    assert [item["name"] for item in items] == [text]
    ops = client.get(f"/api/v1/projects/{pid}/operations", headers=headers).json()["items"]
    assert ops[0]["parameters"] == {text: text}
    assert len(client.get("/api/v1/media", headers=headers).json()["items"]) == 1
    assert client.get("/api/v1/accounts/me", headers=headers).json()["display_name"] == text


@pytest.mark.parametrize("text", SQL_INJECTIONS)
def test_sql_like_credentials_are_just_wrong(client, text) -> None:
    for body in ({"email": text, "password": text}, {"email": "a@example.com", "password": text}):
        response = client.post("/api/v1/auth/sessions", json=body)
        assert response.status_code in (401, 422), response.text
        assert_safe_error(response)
    for path, body in (
        ("/api/v1/auth/refresh", {"refresh_token": text}),
        ("/api/v1/accounts/email-verification", {"token": text}),
        ("/api/v1/auth/password-reset/confirm", {"token": text, "new_password": "x" * 12}),
    ):
        assert_safe_error(client.post(path, json=body))
    response = client.get("/api/v1/accounts/me", headers={"Authorization": f"Bearer {text}"})
    assert_safe_error(response, 401, "unauthorized")


# --- Malformed requests and error shape -------------------------------------------------------


def test_malformed_requests_answer_error_response(client, headers, project) -> None:
    pid = project["id"]
    json_headers = {**headers, "Content-Type": "application/json"}
    cases = [
        client.post("/api/v1/projects", content=b'{"name":', headers=json_headers),
        client.post("/api/v1/projects", content=b"\xff\xfe\x00", headers=json_headers),
        client.post("/api/v1/projects", content=b"[]", headers=json_headers),
        client.post("/api/v1/projects", content=b"null", headers=json_headers),
        client.post(
            "/api/v1/projects", content=b"name=x", headers={**headers, "Content-Type": "text/plain"}
        ),
        client.post(
            "/api/v1/projects",
            json={"name": "x", "kind": "photo", "owner_id": "x"},
            headers=headers,
        ),
        client.post("/api/v1/projects", json={"name": "x", "kind": "<script>"}, headers=headers),
        client.post(
            f"/api/v1/projects/{pid}/operations",
            content=(
                '{"type":"photo.x","base_sequence":0,"client_operation_id":"'
                + str(uuid.uuid4())
                + '","parameters":{"a":NaN}}'
            ).encode(),
            headers=json_headers,
        ),
        client.post(
            f"/api/v1/projects/{pid}/operations",
            content=(
                '{"type":"photo.x","base_sequence":0,"client_operation_id":"'
                + str(uuid.uuid4())
                + '","parameters":'
                + "[" * 50_000
                + "]" * 50_000
                + "}"
            ).encode(),
            headers=json_headers,
        ),
        client.post(
            f"/api/v1/projects/{pid}/operations",
            json=operation(type="history.revert"),
            headers=headers,
        ),
        client.post(
            f"/api/v1/projects/{pid}/operations", json=operation(type="../../x"), headers=headers
        ),
        client.put("/api/v1/projects", headers=headers),
        client.get("/api/v1/does-not-exist", headers=headers),
        client.request("TRACE", "/api/v1/projects", headers=headers),
    ]
    for response in cases:
        assert_safe_error(response)
    assert client.get(f"/api/v1/projects/{pid}", headers=headers).json()["head_sequence"] == 0


def test_signed_url_tampering_answers_error_response(client, headers) -> None:
    data = b"\x89PNG\r\n\x1a\n" + bytes(56)
    created = new_media(client, headers, data).json()
    url = local(created["upload"]["url"])
    path, query = url.split("?")
    params = dict(part.split("=") for part in query.split("&"))
    tampered = [
        f"{path}?expires={int(params['expires']) + 1}&signature={params['signature']}",
        f"{path}?expires={params['expires']}&signature={params['signature'][:-1]}0",
        f"{path}?expires=abc&signature={params['signature']}",
        f"{path}?expires=-1&signature={params['signature']}",
        f"{path}?expires={'9' * 40}&signature={params['signature']}",
        f"{path}?expires={params['expires']}&signature={'z' * 129}",
        f"{path}?expires={params['expires']}&signature=' OR 1=1 --",
        url.replace("/content", "/file"),
    ]
    for candidate in tampered:
        method = "GET" if "/file" in candidate else "PUT"
        response = client.request(method, candidate, content=data)
        assert response.status_code in (403, 422), (candidate, response.text)
        assert_safe_error(response)
    status = client.get(f"/api/v1/media/{created['media']['id']}/upload-status", headers=headers)
    assert status.json()["received_bytes"] == 0


def test_api_responses_carry_security_headers(client, headers, project) -> None:
    pid = project["id"]
    responses = [
        client.get("/api/v1/projects", headers=headers),
        client.get(f"/api/v1/projects/{pid}", headers=headers),
        client.post("/api/v1/projects", json={"name": "x", "kind": "photo"}, headers=headers),
        client.delete(f"/api/v1/projects/{pid}", headers=headers),
        client.get("/api/v1/accounts/me"),
        client.get(f"/api/v1/projects/{uuid.uuid4()}", headers=headers),
        client.get("/api/v1/media?limit=0", headers=headers),
    ]
    for response in responses:
        assert_security_headers(response)
