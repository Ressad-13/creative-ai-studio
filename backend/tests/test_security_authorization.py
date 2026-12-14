"""Authorization matrix generated from the application's own OpenAPI document (SEC).

Every /api/v1 operation is exercised; nothing lists the protected routes by hand.
Only PUBLIC below names the operations that work without a bearer token, so an
endpoint added without authentication makes test_every_operation_requires_a_token
fail. Every operation taking a resource id must answer 404 for another user's id
(never 403, which would reveal that the resource exists).
"""

from __future__ import annotations

import re
import uuid
from datetime import timedelta
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.auth import hash_token
from app.core.database import utcnow
from app.core.rate_limit import MemoryRateLimiter
from app.models.users import AuthSession
from tests.test_security_rate_limits import ROUTES as RATE_LIMITED_ROUTES

API_PREFIX = "/api/v1/"
METHODS = {"get", "post", "put", "patch", "delete"}

# The only operations reachable without a bearer token.
PUBLIC_ACCOUNT_FLOWS = {
    ("POST", "/api/v1/accounts"),  # sign-up
    ("POST", "/api/v1/accounts/email-verification"),
    ("POST", "/api/v1/auth/sessions"),  # sign-in
    ("POST", "/api/v1/auth/refresh"),
    ("POST", "/api/v1/auth/password-reset"),
    ("POST", "/api/v1/auth/password-reset/confirm"),
}
# Signed-URL endpoints: authorized by an HMAC signature in the query instead.
PUBLIC_SIGNED = {
    ("PUT", "/api/v1/media/{media_id}/content"),
    ("GET", "/api/v1/media/{media_id}/file"),
    ("GET", "/api/v1/media/{media_id}/thumbnail/file"),
}
PUBLIC = PUBLIC_ACCOUNT_FLOWS | PUBLIC_SIGNED

# Sample values for string properties constrained by a pattern.
PATTERN_SAMPLES = {"type": "test.edit", "checksum_sha256": "0" * 64}


# --- OpenAPI walking ---------------------------------------------------------------


def openapi_operations(app: FastAPI) -> list[tuple[str, str, dict[str, Any]]]:
    document = app.openapi()
    operations = []
    for path, item in document["paths"].items():
        if not path.startswith(API_PREFIX):
            continue
        for method, operation in item.items():
            if method in METHODS:
                operations.append((method.upper(), path, operation))
    assert operations, "no /api/v1 operation found in the OpenAPI document"
    return operations


def protected_operations(app: FastAPI):
    return [op for op in openapi_operations(app) if (op[0], op[1]) not in PUBLIC]


def path_params(path: str) -> list[str]:
    return re.findall(r"{(\w+)}", path)


class Examples:
    """Minimal valid values built from the JSON schemas of the OpenAPI document."""

    def __init__(self, document: dict[str, Any]) -> None:
        self.components = document.get("components", {}).get("schemas", {})

    def resolve(self, schema: dict[str, Any]) -> dict[str, Any]:
        while "$ref" in schema:
            schema = self.components[schema["$ref"].rsplit("/", 1)[-1]]
        return schema

    def value(self, schema: dict[str, Any], name: str = "") -> Any:
        schema = self.resolve(schema)
        for key in ("anyOf", "oneOf"):
            if key in schema:
                options = [s for s in schema[key] if self.resolve(s).get("type") != "null"]
                return self.value(options[0], name)
        if "allOf" in schema:
            return self.value(schema["allOf"][0], name)
        if "enum" in schema:
            return schema["enum"][0]
        if "const" in schema:
            return schema["const"]
        kind = schema.get("type")
        if kind == "object" or "properties" in schema:
            properties = schema.get("properties", {})
            return {key: self.value(properties[key], key) for key in schema.get("required", [])}
        if kind == "array":
            return []
        if kind == "integer":
            return max(int(schema.get("minimum", 0)), int(schema.get("exclusiveMinimum", -1)) + 1)
        if kind == "number":
            return float(schema.get("minimum", 0))
        if kind == "boolean":
            return False
        if kind == "string":
            if schema.get("format") == "uuid":
                return str(uuid.uuid4())
            if "email" in name:
                return "someone@example.com"
            if "pattern" in schema:
                sample = PATTERN_SAMPLES.get(name)
                assert sample is not None and re.fullmatch(schema["pattern"], sample), (
                    f"add a sample for the pattern property {name!r} to PATTERN_SAMPLES"
                )
                return sample
            text = "a" * max(int(schema.get("minLength", 1)), 12)
            return text[: schema["maxLength"]] if "maxLength" in schema else text
        return None

    def body(self, operation: dict[str, Any]) -> Any:
        content = operation.get("requestBody", {}).get("content", {})
        if "application/json" not in content:
            return None
        return self.value(content["application/json"]["schema"])


def call(api: TestClient, examples: Examples, method: str, path: str, operation, ids, headers):
    url = path
    for name in path_params(path):
        url = url.replace(f"{{{name}}}", str(ids[name]))
    body = examples.body(operation)
    return api.request(method, url, json=body, headers=headers)


def assert_unauthorized(response, label) -> None:
    assert response.status_code == 401, (label, response.status_code, response.text)
    assert response.json()["error"]["code"] == "unauthorized", label
    assert response.headers.get("www-authenticate") == "Bearer", label


# --- 401 without a valid token --------------------------------------------------------


def test_public_allowlist_is_current(app: FastAPI) -> None:
    """A renamed or removed public endpoint must be removed from the allowlist."""
    present = {(method, path) for method, path, _ in openapi_operations(app)}
    assert PUBLIC <= present, PUBLIC - present


def test_protected_operations_declare_bearer_and_401(app: FastAPI) -> None:
    for method, path, operation in protected_operations(app):
        assert {"HTTPBearer": []} in operation.get("security", []), (method, path)
        assert "401" in operation["responses"], (method, path)


def test_every_operation_requires_a_token(
    app: FastAPI, api: TestClient, db_session, user_factory, login
) -> None:
    examples = Examples(app.openapi())
    user = user_factory()

    expired = login(user)
    session = db_session.get(AuthSession, expired.session_id)
    session.access_expires_at = utcnow() - timedelta(seconds=1)
    db_session.commit()

    revoked = login(user)
    response = api.delete(
        "/api/v1/auth/sessions/current", headers={"Authorization": f"Bearer {revoked.access_token}"}
    )
    assert response.status_code == 204

    variants = {
        "no token": {},
        "empty bearer": {"Authorization": "Bearer "},
        "not bearer": {"Authorization": f"Basic {expired.access_token}"},
        "unknown token": {"Authorization": "Bearer not-a-real-token"},
        "expired token": {"Authorization": f"Bearer {expired.access_token}"},
        "revoked token": {"Authorization": f"Bearer {revoked.access_token}"},
    }
    checked = 0
    for method, path, operation in protected_operations(app):
        ids = {name: uuid.uuid4() for name in path_params(path)}
        for label, headers in variants.items():
            response = call(api, examples, method, path, operation, ids, headers)
            assert_unauthorized(response, (label, method, path))
            checked += 1
    assert checked >= 6 * 30  # sanity: the matrix really ran over the API


def test_per_user_rate_limits_are_only_on_protected_operations(app: FastAPI) -> None:
    """rate_limit(..., per="user") needs a signed-in user: on a public operation it would
    refuse every anonymous caller, or be keyed on nothing. Discovered automatically."""
    document = app.openapi()
    for method, path, values in RATE_LIMITED_ROUTES:
        if values["per"] != "user":
            continue
        assert (method, path) not in PUBLIC, (method, path)
        operation = document["paths"][path][method.lower()]
        assert {"HTTPBearer": []} in operation.get("security", []), (method, path)
        assert {"401", "429"} <= set(operation["responses"]), (method, path)


def test_refresh_token_is_not_an_access_token(api: TestClient, user_factory, login) -> None:
    tokens = login(user_factory())
    response = api.get(
        "/api/v1/accounts/me", headers={"Authorization": f"Bearer {tokens.refresh_token}"}
    )
    assert_unauthorized(response, "refresh token used as access token")


def test_token_of_a_deleted_or_deactivated_user_is_refused(
    api: TestClient, db_session: Session, user_factory, login
) -> None:
    user = user_factory()
    tokens = login(user)
    headers = {"Authorization": f"Bearer {tokens.access_token}"}
    assert api.get("/api/v1/accounts/me", headers=headers).status_code == 200
    user.is_active = False
    db_session.commit()
    assert_unauthorized(api.get("/api/v1/accounts/me", headers=headers), "inactive user")
    # Only the hash is stored: the token itself is never in the database.
    session = db_session.get(AuthSession, tokens.session_id)
    assert session.access_token_hash == hash_token(tokens.access_token)
    assert tokens.access_token not in {session.access_token_hash, session.refresh_token_hash}


@pytest.mark.parametrize(("method", "path"), sorted(PUBLIC_SIGNED))
def test_signed_endpoints_refuse_unsigned_requests(api: TestClient, method: str, path: str):
    url = path.replace("{media_id}", str(uuid.uuid4()))
    missing = api.request(method, url, content=b"x")
    assert missing.status_code == 422, missing.text
    forged = api.request(method, f"{url}?expires=9999999999&signature={'0' * 64}", content=b"x")
    assert forged.status_code == 403, forged.text
    assert forged.json()["error"]["code"] == "invalid_signature"


# --- 404 for another user's resources ---------------------------------------------------


def make_resources(api: TestClient, headers: dict[str, str]) -> dict[str, str]:
    """A project with an operation and a version, and an uploaded media with its job."""
    project = api.post("/api/v1/projects", json={"name": "A", "kind": "photo"}, headers=headers)
    project_id = project.json()["id"]
    response = api.post(
        f"/api/v1/projects/{project_id}/operations",
        json={
            "type": "test.edit",
            "parameters": {"ev": 1},
            "base_sequence": 0,
            "client_operation_id": str(uuid.uuid4()),
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    version = api.post(
        f"/api/v1/projects/{project_id}/versions", json={"name": "v1"}, headers=headers
    )
    assert version.status_code == 201, version.text

    import hashlib
    from urllib.parse import urlsplit

    data = b"\x89PNG\r\n\x1a\n" + bytes(100)
    created = api.post(
        "/api/v1/media",
        json={
            "filename": "a.png",
            "content_type": "image/png",
            "size_bytes": len(data),
            "checksum_sha256": hashlib.sha256(data).hexdigest(),
        },
        headers=headers,
    ).json()
    url = urlsplit(created["upload"]["url"])
    assert api.put(f"{url.path}?{url.query}", content=data).status_code == 200
    media_id = created["media"]["id"]
    completed = api.post(f"/api/v1/media/{media_id}/complete", headers=headers)
    assert completed.status_code == 202, completed.text
    # No generation engine is configured: the generation row is written directly.
    from tests.test_generation_support import insert_generation

    me = api.get("/api/v1/accounts/me", headers=headers).json()["id"]
    generation_id = insert_generation(api.app.state.database, uuid.UUID(me))
    from tests.test_generation_support import insert_generation_studio_resources

    studio = insert_generation_studio_resources(api, headers, api.app.state.database, uuid.UUID(me))
    from tests.test_workflows_support import make_workflow_resources

    workflow_ids = make_workflow_resources(api, headers)
    sessions = api.get("/api/v1/auth/sessions", headers=headers).json()["items"]
    return {
        **studio,
        **workflow_ids,
        "session_id": sessions[0]["id"],
        "project_id": project_id,
        "version_id": version.json()["id"],
        "media_id": media_id,
        "job_id": completed.json()["job_id"],
        "generation_id": str(generation_id),
    }


def snapshot(api: TestClient, headers, ids) -> list:
    p = ids["project_id"]
    return [
        api.get(f"/api/v1/projects/{p}", headers=headers).json(),
        api.get(f"/api/v1/projects/{p}/operations", headers=headers).json(),
        api.get(f"/api/v1/projects/{p}/versions", headers=headers).json(),
        api.get(f"/api/v1/media/{ids['media_id']}", headers=headers).json(),
        api.get(f"/api/v1/jobs/{ids['job_id']}", headers=headers).json(),
    ]


def test_another_users_ids_answer_404_everywhere(app, api, user_factory, auth_headers) -> None:
    examples = Examples(app.openapi())
    owner, intruder = auth_headers(user_factory()), auth_headers(user_factory())
    ids = make_resources(api, owner)
    before = snapshot(api, owner, ids)

    checked = []
    for method, path, operation in protected_operations(app):
        names = path_params(path)
        if not names:
            continue
        unknown = set(names) - set(ids)
        assert not unknown, (
            f"{method} {path}: unknown path parameter {unknown}; create such a resource in "
            "make_resources so the matrix can check it"
        )
        assert "404" in operation["responses"], (method, path)
        for variant in ("other user", "random"):
            values = ids if variant == "other user" else {n: uuid.uuid4() for n in names}
            # A fresh quota for each call: a per-user limit (rate_limit(..., per="user"))
            # on the intruder must never turn the 404 under test into a 429.
            app.state.rate_limiter = MemoryRateLimiter()
            response = call(api, examples, method, path, operation, values, intruder)
            assert response.status_code == 404, (variant, method, path, response.text)
            error = response.json()["error"]
            assert set(error) >= {"code", "message"}
            assert error["code"].endswith("not_found"), (method, path, error)
        checked.append((method, path))
    assert len(checked) >= 20
    # The owner's resources are unchanged (nothing was renamed, deleted or appended).
    assert snapshot(api, owner, ids) == before


def test_lists_only_show_own_resources(api, user_factory, auth_headers) -> None:
    owner, intruder = auth_headers(user_factory()), auth_headers(user_factory())
    ids = make_resources(api, owner)
    for path in (
        "/api/v1/projects",
        "/api/v1/projects?include_deleted=true",
        "/api/v1/projects?only_deleted=true",
        "/api/v1/media",
        f"/api/v1/media?project_id={ids['project_id']}",
    ):
        response = api.get(path, headers=intruder)
        assert response.status_code == 200, response.text
        assert response.json()["items"] == [], path
