import pytest
from pydantic import ValidationError

from tests.conftest import make_settings


def test_cors_origins_parsed_from_comma_separated_string() -> None:
    settings = make_settings(cors_origins="http://localhost:3000, https://studio.example/ ")
    assert settings.cors_origins == ["http://localhost:3000", "https://studio.example"]


@pytest.mark.parametrize("origins", ["*", "localhost:3000"])
def test_invalid_cors_origins_rejected(origins: str) -> None:
    with pytest.raises(ValidationError):
        make_settings(cors_origins=origins)


def test_empty_urls_mean_not_configured() -> None:
    settings = make_settings(database_url="", redis_url="  ")
    assert settings.database_url is None
    assert settings.redis_url is None


def test_docs_disabled_in_production() -> None:
    from fastapi.testclient import TestClient

    from app.main import create_app

    client = TestClient(create_app(make_settings(app_env="production")))
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404
