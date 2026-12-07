"""Rate limits (ACC-014, SEC): 429 with Retry-After and ErrorResponse, per client.

The rate-limited endpoints are discovered from the route modules (every use of
app.api.deps.rate_limit), with their own limits, so a new limited endpoint is
covered automatically. The limiter gets a frozen clock so that a fixed window
never rolls over in the middle of a test.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app.api.router import discover_route_modules
from app.core.rate_limit import MemoryRateLimiter
from app.core.security import API_SECURITY_HEADERS
from app.services.accounts_email import KIND_EMAIL_VERIFICATION, MemoryOutbox
from app.services.accounts_passwords import PasswordHasher

NOW = 1_800_000_030.0  # frozen clock, 30 s into a minute
PASSWORD = "correct horse battery"
CLIENT_A = ("203.0.113.10", 40000)
CLIENT_B = ("198.51.100.20", 40000)

# Account flows that must be protected against abuse (ROADMAP stage 1B).
PUBLIC_FLOWS = {
    ("POST", "/api/v1/accounts"),
    ("POST", "/api/v1/accounts/email-verification"),
    ("POST", "/api/v1/auth/sessions"),
    ("POST", "/api/v1/auth/refresh"),
    ("POST", "/api/v1/auth/password-reset"),
    ("POST", "/api/v1/auth/password-reset/confirm"),
}


def rate_limited_routes() -> list[tuple[str, str, dict[str, Any]]]:
    found = []
    for module in discover_route_modules():
        for route in module.router.routes:
            if not isinstance(route, APIRoute):
                continue
            for dependency in route.dependencies:
                call = dependency.dependency
                if call is not None and call.__qualname__.startswith("rate_limit."):
                    values = dict(
                        zip(
                            call.__code__.co_freevars,
                            [cell.cell_contents for cell in call.__closure__ or ()],
                            strict=True,
                        )
                    )
                    for method in route.methods:
                        found.append((method, route.path, values))
    return sorted(found, key=lambda item: (item[1], item[0]))


ROUTES = rate_limited_routes()


@pytest.fixture
def limited_app(app: FastAPI) -> FastAPI:
    app.state.rate_limiter = MemoryRateLimiter(clock=lambda: NOW)
    app.state.password_hasher = PasswordHasher.insecure_for_tests()
    app.state.accounts_email_sender = MemoryOutbox()
    return app


def as_client(app: FastAPI, address: tuple[str, int]) -> TestClient:
    return TestClient(app, client=address)


def assert_429(response, window_seconds: int, code: str = "too_many_requests") -> None:
    assert response.status_code == 429, response.text
    retry_after = int(response.headers["retry-after"])
    assert 1 <= retry_after <= window_seconds
    body = response.json()
    assert set(body) == {"error"}
    assert body["error"]["code"] == code
    assert isinstance(body["error"]["message"], str) and body["error"]["message"]
    for name, value in API_SECURITY_HEADERS.items():
        assert response.headers[name] == value


def test_rate_limits_were_discovered(app: FastAPI) -> None:
    paths = {(method, path) for method, path, _ in ROUTES}
    assert PUBLIC_FLOWS <= paths, PUBLIC_FLOWS - paths
    document = app.openapi()
    for method, path, values in ROUTES:
        assert values["limit"] >= 1 and values["window_seconds"] >= 1
        # The contract tells clients about the 429.
        assert "429" in document["paths"][path][method.lower()]["responses"], (method, path)
    names = [values["name"] for _, _, values in ROUTES]
    assert len(names) == len(set(names)), "two endpoints share a rate-limit bucket"


@pytest.mark.parametrize(
    ("method", "path", "values"), ROUTES, ids=[f"{m} {p}" for m, p, _ in ROUTES]
)
def test_every_rate_limited_endpoint_answers_429_per_client(
    limited_app: FastAPI, method: str, path: str, values: dict[str, Any]
) -> None:
    limit, window = values["limit"], values["window_seconds"]
    first, second = as_client(limited_app, CLIENT_A), as_client(limited_app, CLIENT_B)
    # Invalid or unauthenticated requests count too (the limit applies first).
    for index in range(limit):
        response = first.request(method, path, json={})
        assert response.status_code != 429, (index, response.text)
    assert_429(first.request(method, path, json={}), window)
    # Spoofed forwarding headers do not give a fresh quota.
    spoofed = first.request(
        method,
        path,
        json={},
        headers={
            "X-Forwarded-For": "192.0.2.99",
            "X-Real-IP": "192.0.2.99",
            "Forwarded": "for=192.0.2.99",
        },
    )
    assert_429(spoofed, window)
    # Another client address keeps its own quota.
    assert second.request(method, path, json={}).status_code != 429
    # The limit is per endpoint: client A can still use another limited endpoint.
    other = next((m, p) for m, p, _ in ROUTES if p != path)
    assert first.request(other[0], other[1], json={}).status_code != 429


def test_window_end_restores_the_quota(app: FastAPI) -> None:
    now = [NOW]
    app.state.rate_limiter = MemoryRateLimiter(clock=lambda: now[0])
    client = as_client(app, CLIENT_A)
    for _ in range(60):
        client.post("/api/v1/auth/refresh", json={"refresh_token": "x"})
    response = client.post("/api/v1/auth/refresh", json={"refresh_token": "x"})
    assert_429(response, 60)
    now[0] += int(response.headers["retry-after"])
    response = client.post("/api/v1/auth/refresh", json={"refresh_token": "x"})
    assert response.status_code == 401, response.text


def sign_up_and_in(app: FastAPI, email: str, address: tuple[str, int]) -> dict[str, str]:
    client = as_client(app, address)
    assert (
        client.post("/api/v1/accounts", json={"email": email, "password": PASSWORD}).status_code
        == 201
    )
    response = client.post("/api/v1/auth/sessions", json={"email": email, "password": PASSWORD})
    assert response.status_code == 201, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def test_sign_in_lockout_is_per_email_with_retry_after(limited_app: FastAPI) -> None:
    sign_up_and_in(limited_app, "ada@example.com", CLIENT_A)
    sign_up_and_in(limited_app, "bob@example.com", CLIENT_A)
    wrong = {"email": "ada@example.com", "password": "wrong password!"}
    responses = []
    # Spread over many addresses so the per-IP limit never triggers first.
    for index in range(12):
        client = as_client(limited_app, (f"192.0.2.{index + 1}", 1000))
        responses.append(client.post("/api/v1/auth/sessions", json=wrong))
    assert any(r.status_code == 401 for r in responses)
    assert_429(responses[-1], 15 * 60, code="too_many_attempts")
    # Another address is not locked.
    client = as_client(limited_app, CLIENT_B)
    response = client.post(
        "/api/v1/auth/sessions", json={"email": "bob@example.com", "password": PASSWORD}
    )
    assert response.status_code == 201, response.text


def test_verification_emails_are_limited_per_user(limited_app: FastAPI) -> None:
    ada = sign_up_and_in(limited_app, "ada@example.com", CLIENT_A)
    bob = sign_up_and_in(limited_app, "bob@example.com", CLIENT_B)
    responses = []
    for index in range(7):
        client = as_client(limited_app, (f"192.0.2.{index + 1}", 1000))
        responses.append(client.post("/api/v1/accounts/me/verification-email", headers=ada))
    assert responses[0].status_code == 204
    assert_429(responses[-1], 3600)
    outbox: MemoryOutbox = limited_app.state.accounts_email_sender
    sent = [
        m
        for m in outbox.messages
        if m.to == "ada@example.com" and m.kind == KIND_EMAIL_VERIFICATION
    ]
    assert len(sent) <= 6  # the sign-up email plus at most 5 resends
    client = as_client(limited_app, CLIENT_B)
    assert client.post("/api/v1/accounts/me/verification-email", headers=bob).status_code == 204


def test_password_checks_are_limited_per_user(limited_app: FastAPI) -> None:
    ada = sign_up_and_in(limited_app, "ada@example.com", CLIENT_A)
    responses = []
    for index in range(12):
        client = as_client(limited_app, (f"192.0.2.{index + 1}", 1000))
        responses.append(
            client.post(
                "/api/v1/accounts/me/deletion", json={"password": "not my password"}, headers=ada
            )
        )
    assert responses[0].status_code == 401
    assert_429(responses[-1], 15 * 60, code="too_many_attempts")
    # The account still exists: the limit protects it, it does not delete it.
    client = as_client(limited_app, CLIENT_B)
    assert client.get("/api/v1/accounts/me", headers=ada).status_code == 200
