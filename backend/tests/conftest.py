import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app

FRONTEND_ORIGIN = "http://localhost:3000"


def make_settings(**overrides: object) -> Settings:
    """Settings isolated from the developer's environment and .env file."""
    values: dict[str, object] = {
        "app_env": "test",
        "cors_origins": [FRONTEND_ORIGIN],
        "database_url": None,
        "redis_url": None,
        "health_check_timeout_seconds": 1,
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)  # type: ignore[call-arg]


@pytest.fixture
def client() -> TestClient:
    return TestClient(create_app(make_settings()))
