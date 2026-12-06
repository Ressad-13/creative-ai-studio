"""API responses carry security headers (review finding L5), errors included."""

import pytest
from fastapi.testclient import TestClient

from app.core.security import API_SECURITY_HEADERS
from app.main import create_app
from tests.conftest import FRONTEND_ORIGIN, make_settings


def _assert_security_headers(response, *, csp: bool = True) -> None:
    for name, value in API_SECURITY_HEADERS.items():
        if name == "Content-Security-Policy" and not csp:
            assert name.lower() not in response.headers
        else:
            assert response.headers[name] == value, name


@pytest.mark.parametrize("path", ["/health", "/health/live", "/health/ready", "/does-not-exist"])
def test_security_headers_on_every_route(client: TestClient, path: str) -> None:
    _assert_security_headers(client.get(path))


def test_security_headers_on_unhandled_errors() -> None:
    app = create_app(make_settings())

    @app.get("/boom")
    async def boom() -> None:
        raise RuntimeError("boom")

    response = TestClient(app, raise_server_exceptions=False).get(
        "/boom", headers={"Origin": FRONTEND_ORIGIN}
    )
    assert response.status_code == 500
    _assert_security_headers(response)
    assert response.headers["access-control-allow-origin"] == FRONTEND_ORIGIN


def test_docs_keep_working_without_csp_in_development(client: TestClient) -> None:
    # Swagger UI loads its assets from a CDN; a strict CSP would break it.
    response = client.get("/docs")
    assert response.status_code == 200
    _assert_security_headers(response, csp=False)


def test_framework_is_not_advertised(client: TestClient) -> None:
    response = client.get("/health")
    assert "x-powered-by" not in response.headers
