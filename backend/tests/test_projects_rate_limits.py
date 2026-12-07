"""Per-user rate limits of the projects, operations, versions and photo-state routes."""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from fastapi.routing import APIRoute

from app.api.routes import projects as projects_routes
from app.core.rate_limit import MemoryRateLimiter

NOW = 1_800_000_030.0  # frozen clock, 30 s into a minute


def limited_routes() -> list[tuple[str, str, dict[str, Any]]]:
    found = []
    for route in projects_routes.router.routes:
        assert isinstance(route, APIRoute)
        limits = []
        for dependency in route.dependencies:
            call = dependency.dependency
            if call is not None and call.__qualname__.startswith("rate_limit."):
                assert call.__name__ == "per_user", route.path
                limits.append(
                    dict(
                        zip(
                            call.__code__.co_freevars,
                            [cell.cell_contents for cell in call.__closure__ or ()],
                            strict=True,
                        )
                    )
                )
        assert len(limits) == 1, f"{route.path} must have exactly one rate limit"
        for method in route.methods:
            found.append((method, route.path, limits[0]))
    return sorted(found, key=lambda item: (item[1], item[0]))


ROUTES = limited_routes()


def test_every_route_is_limited_per_user_with_the_expected_budget(app):
    document = app.openapi()
    expected = {
        ("POST", "/api/v1/projects/{project_id}/operations"): projects_routes.OPERATION_LIMIT,
        ("POST", "/api/v1/projects/{project_id}/operations/undo"): projects_routes.OPERATION_LIMIT,
        ("POST", "/api/v1/projects/{project_id}/operations/redo"): projects_routes.OPERATION_LIMIT,
    }
    names = set()
    for method, path, values in ROUTES:
        assert values["window_seconds"] == projects_routes.RATE_WINDOW_SECONDS
        default = projects_routes.READ_LIMIT if method == "GET" else projects_routes.WRITE_LIMIT
        assert values["limit"] == expected.get((method, path), default), (method, path)
        assert "429" in document["paths"][path][method.lower()]["responses"], (method, path)
        names.add(values["name"])
    assert len(names) == len(ROUTES), "each endpoint has its own bucket"
    assert len(ROUTES) == 19


def concrete(path: str) -> str:
    return path.replace("{project_id}", str(uuid.uuid4())).replace(
        "{version_id}", str(uuid.uuid4())
    )


@pytest.mark.parametrize(
    ("method", "path", "values"), ROUTES, ids=[f"{m} {p}" for m, p, _ in ROUTES]
)
def test_every_route_answers_429_per_user(
    app, api, user_factory, auth_headers, method, path, values
):
    limiter = MemoryRateLimiter(clock=lambda: NOW)
    app.state.rate_limiter = limiter
    ada, bob = user_factory(), user_factory()
    ada_headers, bob_headers = auth_headers(ada), auth_headers(bob)
    name, limit, window = values["name"], values["limit"], values["window_seconds"]
    # Use up all but one request of Ada's quota without sending them all.
    for _ in range(limit - 1):
        limiter.hit(f"{name}:user:{ada.id}", limit, window)

    url = concrete(path)
    # The last allowed request (an unknown id or an empty body: counted all the same).
    assert api.request(method, url, json={}, headers=ada_headers).status_code != 429
    response = api.request(method, url, json={}, headers=ada_headers)
    assert response.status_code == 429, response.text
    assert response.json()["error"]["code"] == "too_many_requests"
    assert 1 <= int(response.headers["retry-after"]) <= window
    # Another user keeps their own quota; Ada can still use another endpoint.
    assert api.request(method, url, json={}, headers=bob_headers).status_code != 429
    other_method, other_path, _ = next(r for r in ROUTES if r[1] != path or r[0] != method)
    assert (
        api.request(other_method, concrete(other_path), json={}, headers=ada_headers).status_code
        != 429
    )


def test_unauthenticated_requests_answer_401_before_counting(app, api):
    limiter = MemoryRateLimiter(clock=lambda: NOW)
    app.state.rate_limiter = limiter
    for _ in range(3):
        assert api.get("/api/v1/projects").status_code == 401
    assert limiter._counts == {}


def test_real_requests_reach_the_limit(app, api, user_factory, auth_headers):
    """End to end without pre-filling: the write budget of project creation."""
    app.state.rate_limiter = MemoryRateLimiter(clock=lambda: NOW)
    headers = auth_headers(user_factory())
    for index in range(projects_routes.WRITE_LIMIT):
        response = api.post(
            "/api/v1/projects", json={"name": f"P{index}", "kind": "photo"}, headers=headers
        )
        assert response.status_code == 201, (index, response.text)
    response = api.post("/api/v1/projects", json={"name": "x", "kind": "photo"}, headers=headers)
    assert response.status_code == 429
