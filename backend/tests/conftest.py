import os
import uuid
from collections.abc import Callable, Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.auth import IssuedTokens, issue_session, normalize_email
from app.core.config import Settings
from app.core.database import Database
from app.main import create_app
from app.models.users import User

FRONTEND_ORIGIN = "http://localhost:3000"

# Database tests use SQLite by default (no service needed). With TEST_POSTGRES_URL
# set (CI integration job), the same tests run against real PostgreSQL; that
# database is emptied by the tests, so never point it at data you want to keep.
POSTGRES_URL = os.environ.get("TEST_POSTGRES_URL")


def make_settings(**overrides: object) -> Settings:
    """Settings isolated from the developer's environment and .env file."""
    values: dict[str, object] = {
        "app_env": "test",
        "cors_origins": [FRONTEND_ORIGIN],
        "database_url": None,
        "redis_url": None,
        "rate_limit_multiplier": 1,
        "health_check_timeout_seconds": 1,
        "secret_key": "test-secret-key-0123456789abcdef0123456789",
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)  # type: ignore[call-arg]


@pytest.fixture
def client() -> TestClient:
    """An application without database (health and infrastructure tests)."""
    return TestClient(create_app(make_settings()))


# --- Shared fixtures for API tests with a database (every track) -------------


@pytest.fixture
def database_url(tmp_path) -> str:
    return POSTGRES_URL or f"sqlite:///{tmp_path / 'test.db'}"


@pytest.fixture
def settings(database_url: str, tmp_path) -> Settings:
    return make_settings(database_url=database_url, media_storage_path=tmp_path / "media")


@pytest.fixture
def app(settings: Settings) -> Iterator[FastAPI]:
    """An application with an empty database created from the models."""
    application = create_app(settings)
    database: Database = application.state.database
    database.drop_all()
    database.create_all()
    yield application
    database.drop_all()
    database.dispose()


@pytest.fixture
def api(app: FastAPI) -> TestClient:
    return TestClient(app)


@pytest.fixture
def db_session(app: FastAPI) -> Iterator[Session]:
    """A session on the test database, for arranging data and checking results."""
    session = app.state.database.sessions()
    yield session
    session.close()


@pytest.fixture
def user_factory(db_session: Session) -> Callable[..., User]:
    def make(email: str | None = None, **values: object) -> User:
        user = User(email=normalize_email(email or f"user-{uuid.uuid4().hex[:8]}@example.com"))
        for key, value in values.items():
            setattr(user, key, value)
        db_session.add(user)
        db_session.commit()
        return user

    return make


@pytest.fixture
def login(db_session: Session, settings: Settings) -> Callable[[User], IssuedTokens]:
    """Issue a real session for a user (without going through the sign-in endpoint)."""

    def issue(user: User) -> IssuedTokens:
        tokens = issue_session(db_session, user, settings)
        db_session.commit()
        return tokens

    return issue


@pytest.fixture
def auth_headers(login: Callable[[User], IssuedTokens]) -> Callable[[User], dict[str, str]]:
    def headers(user: User) -> dict[str, str]:
        return {"Authorization": f"Bearer {login(user).access_token}"}

    return headers
