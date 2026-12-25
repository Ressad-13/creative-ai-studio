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
        "error": {"code": "internal_error", "message": "Une erreur inattendue est survenue."}
    }
    assert "internal secret detail" not in response.text
    assert response.headers["access-control-allow-origin"] == FRONTEND_ORIGIN


def test_api_error_has_its_own_code_and_headers(client) -> None:
    from fastapi import APIRouter

    from app.core.errors import ApiError

    router = APIRouter()

    @router.get("/test/api-error")
    def fail() -> None:
        raise ApiError(409, "email_taken", "This email is already used.", headers={"X-A": "1"})

    client.app.include_router(router)
    response = client.get("/test/api-error")
    assert response.status_code == 409
    assert response.headers["x-a"] == "1"
    assert response.json() == {
        "error": {"code": "email_taken", "message": "This email is already used."}
    }
