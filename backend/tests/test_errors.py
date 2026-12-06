from fastapi.testclient import TestClient

from app.main import create_app
from tests.conftest import FRONTEND_ORIGIN, make_settings


def test_unknown_route_returns_json_error(client: TestClient) -> None:
    response = client.get("/does-not-exist")
    assert response.status_code == 404
    assert response.json() == {"error": {"code": "not_found", "message": "Not Found"}}


def test_method_not_allowed_returns_json_error(client: TestClient) -> None:
    response = client.post("/health")
    assert response.status_code == 405
    assert response.json()["error"]["code"] == "method_not_allowed"


def test_unhandled_exception_is_generic_and_keeps_cors_headers() -> None:
    app = create_app(make_settings())

    @app.get("/boom")
    async def boom() -> None:
        raise RuntimeError("internal secret detail")

    client = TestClient(app, raise_server_exceptions=False)
    response = client.get("/boom", headers={"Origin": FRONTEND_ORIGIN})

    assert response.status_code == 500
    assert response.json() == {
        "error": {"code": "internal_error", "message": "An unexpected error occurred."}
    }
    assert "internal secret detail" not in response.text
    assert response.headers["access-control-allow-origin"] == FRONTEND_ORIGIN
