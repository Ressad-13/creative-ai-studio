"""Rate limits (ACC-014, SEC): 429 with Retry-After and ErrorResponse, per client.

The rate-limited endpoints are discovered from the route modules (every use of
app.api.deps.rate_limit), with their own limits, so a new limited endpoint is
covered automatically. The limiter gets a frozen clock so that a fixed window
never rolls over in the middle of a test.
"""

from __future__ import annotations

import re
import uuid
from typing import Annotated, Any

import pytest
from fastapi import APIRouter, FastAPI
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app.api.deps import CurrentUser, rate_limit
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


def _rate_limit_calls(dependant) -> list:
    """Every rate_limit dependency of a route, however it is declared (route or router
    dependencies, parameters, sub-dependencies)."""
    found = []
    for sub in dependant.dependencies:
        call = sub.call
        if call is not None and getattr(call, "__qualname__", "").startswith("rate_limit."):
            found.append(call)
        found.extend(_rate_limit_calls(sub))
    return found


def _limit_values(call) -> dict[str, Any]:
    values = dict(
        zip(
            call.__code__.co_freevars,
            [cell.cell_contents for cell in call.__closure__ or ()],
            strict=True,
        )
    )
    # per="user" or per="ip" (app.api.deps.rate_limit): the inner function's name tells.
    values.setdefault("per", "user" if call.__name__ == "per_user" else "ip")
    return values


def rate_limited_routes() -> list[tuple[str, str, dict[str, Any]]]:
    found = []
    for module in discover_route_modules():
        for route in module.router.routes:
            if not isinstance(route, APIRoute):
                continue
            calls = {id(call): call for call in _rate_limit_calls(route.dependant)}
            for call in calls.values():
                values = _limit_values(call)
                for method in route.methods:
                    found.append((method, route.path, values))
    return sorted(found, key=lambda item: (item[1], item[0], item[2]["name"]))


ROUTES = rate_limited_routes()
IP_ROUTES = [route for route in ROUTES if route[2]["per"] == "ip"]
# Per-user limits (rate_limit(..., per="user")): projects, media... as the tracks add them.
USER_ROUTES = [route for route in ROUTES if route[2]["per"] == "user"]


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
    assert all(values["per"] in {"ip", "user"} for _, _, values in ROUTES)
    # The public account flows have no user yet: they must be limited per IP.
    ip_paths = {(method, path) for method, path, _ in IP_ROUTES}
    assert PUBLIC_FLOWS <= ip_paths, PUBLIC_FLOWS - ip_paths


@pytest.mark.parametrize(
    ("method", "path", "values"), IP_ROUTES, ids=[f"{m} {p}" for m, p, _ in IP_ROUTES]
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


# Probe limits (module level: annotations are resolved from the module globals).
PROBE_PER_USER = rate_limit("quality_probe_user", limit=4, window_seconds=120, per="user")
ProbePerIp = Annotated[None, rate_limit("quality_probe_ip", limit=4, window_seconds=120)]


def concrete(path: str) -> str:
    return re.sub(r"{\w+}", lambda _: str(uuid.uuid4()), path)


def check_per_user_quota(
    app: FastAPI, method: str, path: str, values: dict[str, Any], user_factory, login
) -> None:
    """A per-user limit counts per signed-in user: not per IP, not per device."""
    limit, window = values["limit"], values["window_seconds"]
    url = concrete(path)
    from_a, from_b = as_client(app, CLIENT_A), as_client(app, CLIENT_B)
    ada, bob = user_factory(), user_factory()
    ada_phone = {"Authorization": f"Bearer {login(ada).access_token}"}
    ada_laptop = {"Authorization": f"Bearer {login(ada).access_token}"}
    bob_headers = {"Authorization": f"Bearer {login(bob).access_token}"}

    # Without a valid token: 401 first, and nothing is counted for anybody.
    for headers in ({}, {"Authorization": "Bearer not-a-real-token"}):
        for _ in range(limit + 1):
            response = from_a.request(method, url, json={}, headers=headers)
            assert response.status_code == 401, response.text

    # Ada spends her quota from two addresses and two sessions: one shared quota.
    for index in range(limit):
        client = from_a if index % 2 == 0 else from_b
        headers = ada_phone if index % 3 else ada_laptop
        response = client.request(method, url, json={}, headers=headers)
        assert response.status_code != 429, (index, response.text)
    assert_429(from_a.request(method, url, json={}, headers=ada_phone), window)
    assert_429(from_b.request(method, url, json={}, headers=ada_laptop), window)
    # A third address does not give her a fresh quota either.
    from_c = as_client(app, ("192.0.2.77", 5000))
    assert_429(from_c.request(method, url, json={}, headers=ada_phone), window)

    # Bob, behind the same address as Ada, has his own full quota.
    for index in range(limit):
        response = from_a.request(method, url, json={}, headers=bob_headers)
        assert response.status_code != 429, (index, response.text)
    assert_429(from_a.request(method, url, json={}, headers=bob_headers), window)


@pytest.mark.parametrize(
    ("method", "path", "values"), USER_ROUTES, ids=[f"{m} {p}" for m, p, _ in USER_ROUTES]
)
def test_every_per_user_limit_counts_per_user_not_per_ip(
    limited_app: FastAPI, user_factory, login, method: str, path: str, values: dict[str, Any]
) -> None:
    check_per_user_quota(limited_app, method, path, values, user_factory, login)


def test_per_user_limits_are_discovered_and_checked(
    limited_app: FastAPI, user_factory, login
) -> None:
    """The discovery and the per-user check on a probe route, so both stay tested
    whether or not a route module already uses per="user"."""
    router = APIRouter()

    @router.post("/quality-probe/{item_id}", dependencies=[PROBE_PER_USER])
    def probe(item_id: uuid.UUID, user: CurrentUser) -> dict[str, str]:
        return {"user": str(user.id)}

    @router.get("/quality-probe-param")
    def probe_param(user: CurrentUser, _limit: ProbePerIp) -> dict[str, str]:
        return {"user": str(user.id)}

    limited_app.include_router(router)
    found = {
        (method, path): values
        for route in router.routes
        for call in _rate_limit_calls(route.dependant)
        for method in route.methods
        for values in [_limit_values(call)]
        for path in [route.path]
    }
    user_values = found[("POST", "/quality-probe/{item_id}")]
    assert (user_values["name"], user_values["per"], user_values["limit"]) == (
        "quality_probe_user",
        "user",
        4,
    )
    # A limit declared as a parameter is found too.
    assert found[("GET", "/quality-probe-param")]["per"] == "ip"
    check_per_user_quota(
        limited_app, "POST", "/quality-probe/{item_id}", user_values, user_factory, login
    )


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
