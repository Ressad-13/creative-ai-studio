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


def test_preflight_allows_the_api_methods_and_headers(client: TestClient) -> None:
    # Write routes and bearer authentication exist since phase 1.
    for method in ("POST", "PUT", "PATCH", "DELETE"):
        preflight = client.options(
            "/health",
            headers={
                "Origin": FRONTEND_ORIGIN,
                "Access-Control-Request-Method": method,
                "Access-Control-Request-Headers": "Authorization, Content-Type, If-Match",
            },
        )
        assert preflight.status_code == 200, method
        assert "access-control-allow-credentials" not in preflight.headers


def test_preflight_refuses_unlisted_methods_and_headers(client: TestClient) -> None:
    for method in ("TRACE", "CONNECT"):
        preflight = client.options(
            "/health",
            headers={"Origin": FRONTEND_ORIGIN, "Access-Control-Request-Method": method},
        )
        assert preflight.status_code == 400, method
    preflight = client.options(
        "/health",
        headers={
            "Origin": FRONTEND_ORIGIN,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "X-Unlisted-Header",
        },
    )
    assert preflight.status_code == 400
