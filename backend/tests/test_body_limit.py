"""Request body size limit (app/core/body_limit.py, owner decision D6)."""

from fastapi import APIRouter, FastAPI, Request
from fastapi.testclient import TestClient

from app.api.deps import CurrentUser, rate_limit
from app.core.body_limit import BodySizeLimitMiddleware
from app.main import create_app
from tests.conftest import make_settings


def echo_app(max_bytes: int = 100) -> FastAPI:
    app = FastAPI()

    @app.post("/echo")
    async def echo(request: Request) -> dict[str, int]:
        return {"size": len(await request.body())}

    @app.put("/stream/{name}/content")
    async def stream(request: Request) -> dict[str, int]:
        return {"size": len(await request.body())}

    app.add_middleware(
        BodySizeLimitMiddleware, max_bytes=max_bytes, streamed=[r"/stream/[^/]+/content"]
    )
    return app


def test_body_within_the_limit_is_passed_through() -> None:
    response = TestClient(echo_app()).post("/echo", content=b"x" * 100)
    assert response.json() == {"size": 100}


def test_declared_oversized_body_is_refused_before_reading() -> None:
    reads = 0

    async def app(scope, receive, send):  # pragma: no cover - must not be called
        nonlocal reads
        reads += 1

    middleware = BodySizeLimitMiddleware(app, max_bytes=10)
    client = TestClient(middleware)
    response = client.post("/anything", content=b"x" * 11)
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "request_too_large"
    assert reads == 0


def test_chunked_oversized_body_is_cut_and_refused() -> None:
    def chunks():
        for _ in range(50):
            yield b"x" * 10

    response = TestClient(echo_app()).post("/echo", content=chunks())
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "request_too_large"


def test_streamed_paths_are_not_limited() -> None:
    response = TestClient(echo_app()).put("/stream/a/content", content=b"x" * 1000)
    assert response.json() == {"size": 1000}


def test_application_refuses_json_above_the_configured_limit() -> None:
    client = TestClient(create_app(make_settings(max_request_body_bytes=2048)))
    response = client.post(
        "/api/v1/auth/sessions",
        content=b'{"email": "' + b"a" * 4096 + b'"}',
        headers={"Content-Type": "application/json", "Origin": "http://localhost:3000"},
    )
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "request_too_large"
    # The outer layers still add their headers to the 413.
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"


def test_default_limit_is_one_mebibyte() -> None:
    assert make_settings().max_request_body_bytes == 1024**2


def test_per_user_rate_limit_counts_each_user_separately(
    app, api, user_factory, auth_headers
) -> None:
    router = APIRouter()

    @router.get("/limited", dependencies=[rate_limit("t", limit=2, window_seconds=60, per="user")])
    def limited(user: CurrentUser) -> dict[str, str]:
        return {"ok": "yes"}

    app.include_router(router)
    ada, bob = user_factory(), user_factory()
    ada_headers, bob_headers = auth_headers(ada), auth_headers(bob)
    assert [api.get("/limited", headers=ada_headers).status_code for _ in range(3)] == [
        200,
        200,
        429,
    ]
    assert api.get("/limited", headers=bob_headers).status_code == 200
    # Unauthenticated requests are refused before being counted.
    assert api.get("/limited").status_code == 401
