import socket
from datetime import datetime

from fastapi.testclient import TestClient

from app.core.config import API_VERSION, SERVICE_NAME
from app.main import create_app
from tests.conftest import make_settings


def _closed_port() -> int:
    """A local TCP port with nothing listening on it."""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def test_health_reports_service_identity(client: TestClient) -> None:
    response = client.get("/health")

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert body["service"] == SERVICE_NAME
    assert body["version"] == API_VERSION
    assert body["environment"] == "test"
    # Process uptime is no longer published (it reveals restart times).
    assert "uptime_seconds" not in body
    datetime.fromisoformat(body["timestamp"])


def test_health_is_degraded_when_dependencies_not_configured(client: TestClient) -> None:
    body = client.get("/health").json()

    assert body["status"] == "degraded"
    assert body["checks"]["database"] == {
        "status": "not_configured",
        "latency_ms": None,
        "detail": "DATABASE_URL n'est pas défini.",
    }
    assert body["checks"]["redis"]["status"] == "not_configured"


def test_health_reports_unreachable_dependencies_without_leaking_urls() -> None:
    port = _closed_port()
    secret = "s3cr3t-password"
    settings = make_settings(
        database_url=f"postgresql://user:{secret}@127.0.0.1:{port}/db",
        redis_url=f"redis://:{secret}@127.0.0.1:{port}/0",
    )
    response = TestClient(create_app(settings)).get("/health")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "degraded"
    assert body["checks"]["database"]["status"] == "error"
    assert body["checks"]["redis"]["status"] == "error"
    assert secret not in response.text
    assert str(port) not in response.text
