"""Application factory and per-instance settings (review findings L6 and L7)."""

import os
import subprocess
import sys
from pathlib import Path

from fastapi.testclient import TestClient

from app.api.deps import get_app_settings
from app.main import create_app
from tests.conftest import make_settings

BACKEND = Path(__file__).resolve().parents[1]


def _python(code: str, **env: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603
        [sys.executable, "-c", code],
        cwd=BACKEND,
        env={**os.environ, **env},
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


def test_importing_the_module_does_not_build_the_app() -> None:
    # Before the fix, `app = create_app()` ran at import: an invalid
    # environment variable made every import of app.main fail.
    result = _python("import app.main", CORS_ORIGINS="*")
    assert result.returncode == 0, result.stderr


def test_invalid_settings_still_fail_when_the_app_is_created() -> None:
    result = _python("from app.main import create_app; create_app()", CORS_ORIGINS="*")
    assert result.returncode != 0
    assert "CORS_ORIGINS must list explicit origins" in result.stderr


def test_legacy_module_attribute_still_provides_an_app() -> None:
    # `uvicorn app.main:app` keeps working (lazy module attribute).
    result = _python("from app.main import app; print(type(app).__name__)")
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "FastAPI"


def test_settings_are_per_application_without_dependency_overrides() -> None:
    dev = create_app(make_settings(app_env="development"))
    prod = create_app(make_settings(app_env="production"))

    assert dev.dependency_overrides == {}
    assert prod.dependency_overrides == {}
    assert TestClient(dev).get("/health").json()["environment"] == "development"
    assert TestClient(prod).get("/health").json()["environment"] == "production"


def test_tests_can_still_override_settings() -> None:
    app = create_app(make_settings(app_env="development"))
    app.dependency_overrides[get_app_settings] = lambda: make_settings(app_env="test")
    assert TestClient(app).get("/health").json()["environment"] == "test"
