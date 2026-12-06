from fastapi.testclient import TestClient

from tests.conftest import FRONTEND_ORIGIN


def test_allowed_origin_receives_cors_header(client: TestClient) -> None:
    response = client.get("/health", headers={"Origin": FRONTEND_ORIGIN})
    assert response.headers["access-control-allow-origin"] == FRONTEND_ORIGIN
    assert "access-control-allow-credentials" not in response.headers


def test_preflight_from_allowed_origin(client: TestClient) -> None:
    response = client.options(
        "/health",
        headers={"Origin": FRONTEND_ORIGIN, "Access-Control-Request-Method": "GET"},
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == FRONTEND_ORIGIN


def test_unknown_origin_is_not_allowed(client: TestClient) -> None:
    response = client.get("/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in response.headers

    preflight = client.options(
        "/health",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"},
    )
    assert preflight.status_code == 400
    assert "access-control-allow-origin" not in preflight.headers


def test_preflight_refuses_methods_without_routes(client: TestClient) -> None:
    # Only GET routes exist: the CORS policy must not advertise write methods.
    for method in ("POST", "PUT", "PATCH", "DELETE"):
        preflight = client.options(
            "/health",
            headers={"Origin": FRONTEND_ORIGIN, "Access-Control-Request-Method": method},
        )
        assert preflight.status_code == 400, method
        assert "POST" not in preflight.headers.get("access-control-allow-methods", "")


def test_preflight_refuses_headers_without_use(client: TestClient) -> None:
    # No route reads Authorization (there is no authentication yet).
    preflight = client.options(
        "/health",
        headers={
            "Origin": FRONTEND_ORIGIN,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "Authorization",
        },
    )
    assert preflight.status_code == 400
