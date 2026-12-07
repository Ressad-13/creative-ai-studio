"""Rate limits of the media and jobs routes (backend-media track).

Every route of app/api/routes/media.py and jobs.py is limited: per signed-in user
for the bearer routes, per client IP for the signed-URL routes. The limits are
discovered from the routes (decorator dependencies and endpoint parameters), so a
new route without a limit fails here. The limiter gets a frozen clock so a fixed
window never rolls over in the middle of a test.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app.api.routes import jobs as jobs_routes
from app.api.routes import media as media_routes
from app.core.rate_limit import MemoryRateLimiter
from tests.test_media_support import create_media, put_chunk, query_of

NOW = 1_800_000_030.0  # 30 s into a minute
SIGNED_PATHS = {
    "/api/v1/media/{media_id}/content",
    "/api/v1/media/{media_id}/file",
    "/api/v1/media/{media_id}/thumbnail/file",
}


def _limits_of(route: APIRoute) -> list[dict[str, Any]]:
    found = []

    def walk(dependant) -> None:
        for sub in dependant.dependencies:
            call = sub.call
            if call is not None and getattr(call, "__qualname__", "").startswith("rate_limit."):
                values = dict(
                    zip(
                        call.__code__.co_freevars,
                        [cell.cell_contents for cell in call.__closure__ or ()],
                        strict=True,
                    )
                )
                values["per"] = "user" if call.__name__ == "per_user" else "ip"
                found.append(values)
            walk(sub)

    walk(route.dependant)
    return found


def limited_routes() -> list[tuple[str, str, dict[str, Any]]]:
    routes = []
    for module in (media_routes, jobs_routes):
        for route in module.router.routes:
            assert isinstance(route, APIRoute)
            limits = _limits_of(route)
            assert len(limits) == 1, (route.path, limits)
            for method in route.methods:
                routes.append((method, route.path, limits[0]))
    return sorted(routes, key=lambda item: (item[1], item[0]))


ROUTES = limited_routes()


@pytest.fixture
def limiter(app) -> MemoryRateLimiter:
    app.state.rate_limiter = MemoryRateLimiter(clock=lambda: NOW)
    return app.state.rate_limiter


@pytest.fixture
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


def concrete(path: str) -> str:
    return path.replace("{media_id}", str(uuid.uuid4())).replace("{job_id}", str(uuid.uuid4()))


def assert_429(response, window: int) -> None:
    assert response.status_code == 429, response.text
    assert 1 <= int(response.headers["retry-after"]) <= window
    assert response.json()["error"]["code"] == "too_many_requests"


def test_every_media_and_jobs_route_is_limited_with_named_constants(app):
    assert len(ROUTES) == 13  # 11 media routes, 2 jobs routes
    names = [values["name"] for _, _, values in ROUTES]
    assert len(names) == len(set(names)), "two endpoints share a rate-limit bucket"
    document = app.openapi()
    allowed = {
        media_routes.READ_LIMIT,
        media_routes.WRITE_LIMIT,
        media_routes.CREATE_LIMIT,
        media_routes.SIGNED_URL_LIMIT,
        jobs_routes.READ_LIMIT,
        jobs_routes.WRITE_LIMIT,
    }
    for method, path, values in ROUTES:
        assert values["per"] == ("ip" if path in SIGNED_PATHS else "user"), path
        assert values["limit"] in allowed and values["window_seconds"] == 60
        assert "429" in document["paths"][path][method.lower()]["responses"], (method, path)
    by_route = {(m, p): v for m, p, v in ROUTES}
    assert by_route[("GET", "/api/v1/media")]["limit"] == 600
    assert by_route[("POST", "/api/v1/media/{media_id}/complete")]["limit"] == 120
    assert by_route[("POST", "/api/v1/media")]["limit"] == 60
    assert by_route[("PUT", "/api/v1/media/{media_id}/content")]["limit"] == 2400


@pytest.mark.parametrize(
    ("method", "path", "values"),
    [r for r in ROUTES if r[1] not in SIGNED_PATHS],
    ids=[f"{m} {p}" for m, p, _ in ROUTES if p not in SIGNED_PATHS],
)
def test_bearer_routes_answer_429_per_user(
    api, limiter, user, headers, user_factory, auth_headers, method, path, values
):
    name, limit, window = values["name"], values["limit"], values["window_seconds"]
    # Unauthenticated requests are refused with 401 and never counted.
    assert api.request(method, concrete(path), json={}).status_code == 401
    assert limiter.peek(f"{name}:user:{user.id}", limit, window).remaining == limit
    for _ in range(limit - 1):
        limiter.hit(f"{name}:user:{user.id}", limit, window)
    # The last allowed request goes through (whatever its answer), the next one is 429.
    assert api.request(method, concrete(path), json={}, headers=headers).status_code != 429
    assert_429(api.request(method, concrete(path), json={}, headers=headers), window)
    # Another IP does not help: the quota belongs to the user.
    other_ip = TestClient(api.app, client=("198.51.100.7", 1000))
    assert_429(other_ip.request(method, concrete(path), json={}, headers=headers), window)
    # Another user keeps their own quota.
    other = auth_headers(user_factory())
    assert api.request(method, concrete(path), json={}, headers=other).status_code != 429


@pytest.mark.parametrize(
    ("method", "path", "values"),
    [r for r in ROUTES if r[1] in SIGNED_PATHS],
    ids=[f"{m} {p}" for m, p, _ in ROUTES if p in SIGNED_PATHS],
)
def test_signed_url_routes_answer_429_per_ip(api, limiter, method, path, values):
    name, limit, window = values["name"], values["limit"], values["window_seconds"]
    for _ in range(limit - 1):
        limiter.hit(f"{name}:testclient", limit, window)
    assert api.request(method, concrete(path)).status_code != 429
    assert_429(api.request(method, concrete(path)), window)
    other_ip = TestClient(api.app, client=("198.51.100.7", 1000))
    assert other_ip.request(method, concrete(path)).status_code != 429


def test_job_cancel_limit_counts_real_requests(api, limiter, headers):
    limit = jobs_routes.WRITE_LIMIT
    path = f"/api/v1/jobs/{uuid.uuid4()}/cancel"
    for index in range(limit):
        assert api.post(path, headers=headers).status_code == 404, index
    assert_429(api.post(path, headers=headers), 60)


def test_a_chunked_upload_of_many_chunks_stays_within_the_limits(api, limiter, headers):
    """Many small chunks (a slow connection) must not hit the signed-URL limit."""
    data = b"\x89PNG\r\n\x1a\n" + bytes(range(256)) * 8
    created = create_media(api, headers, data)
    url = created["upload"]["url"]
    step = 16
    for start in range(0, len(data), step):
        response = put_chunk(api, url, data[start : start + step], start, len(data))
        assert response.status_code == 200, response.text
    assert response.json() == {"received_bytes": len(data)}
    assert len(range(0, len(data), step)) == 129
    assert query_of(url)["signature"]
