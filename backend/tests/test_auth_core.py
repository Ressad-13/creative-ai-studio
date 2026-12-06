"""Shared authentication interface: tokens (app/core/auth.py) and CurrentUser (app/api/deps.py)."""

from datetime import timedelta

import pytest
from fastapi import APIRouter, FastAPI
from fastapi.testclient import TestClient

from app.api.deps import CurrentSession, CurrentUser, DbSession
from app.core import auth
from app.core.database import utcnow


@pytest.fixture
def protected(app: FastAPI) -> TestClient:
    router = APIRouter()

    @router.get("/test/me")
    def me(user: CurrentUser) -> dict[str, str]:
        return {"id": str(user.id), "email": user.email}

    @router.post("/test/sign-out")
    def sign_out(session: CurrentSession, db: DbSession) -> dict[str, bool]:
        auth.revoke_session(session)
        db.commit()
        return {"ok": True}

    app.include_router(router)
    return TestClient(app)


def test_valid_token_identifies_the_user(protected, user_factory, auth_headers) -> None:
    user = user_factory("Ada@Example.com")
    response = protected.get("/test/me", headers=auth_headers(user))
    assert response.status_code == 200
    assert response.json() == {"id": str(user.id), "email": "ada@example.com"}


@pytest.mark.parametrize(
    "headers",
    [{}, {"Authorization": "Bearer not-a-token"}, {"Authorization": "Basic dXNlcjpwYXNz"}],
)
def test_missing_or_invalid_token_is_401(protected, headers) -> None:
    response = protected.get("/test/me", headers=headers)
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    assert response.json()["error"]["code"] == "unauthorized"


def test_expired_token_is_401(protected, user_factory, login, db_session) -> None:
    tokens = login(user_factory())
    session = auth.authenticate(db_session, tokens.access_token)
    session.access_expires_at = utcnow() - timedelta(seconds=1)
    db_session.commit()
    response = protected.get("/test/me", headers={"Authorization": f"Bearer {tokens.access_token}"})
    assert response.status_code == 401


def test_inactive_user_is_401(protected, user_factory, login, db_session) -> None:
    user = user_factory()
    tokens = login(user)
    user.is_active = False
    db_session.commit()
    response = protected.get("/test/me", headers={"Authorization": f"Bearer {tokens.access_token}"})
    assert response.status_code == 401


def test_revoked_session_is_401(protected, user_factory, login) -> None:
    headers = {"Authorization": f"Bearer {login(user_factory()).access_token}"}
    assert protected.post("/test/sign-out", headers=headers).status_code == 200
    assert protected.get("/test/me", headers=headers).status_code == 401


def test_tokens_are_stored_hashed(user_factory, login, db_session) -> None:
    tokens = login(user_factory())
    session = auth.authenticate(db_session, tokens.access_token)
    assert session.access_token_hash == auth.hash_token(tokens.access_token)
    assert tokens.access_token not in (session.access_token_hash, session.refresh_token_hash)
    assert len(tokens.access_token) >= 43  # 32 random bytes, URL-safe base64


def test_refresh_token_rotates_once(user_factory, login, db_session, settings) -> None:
    first = login(user_factory())
    second = auth.rotate_refresh_token(db_session, first.refresh_token, settings)
    db_session.commit()
    assert second is not None and second.session_id == first.session_id
    assert auth.authenticate(db_session, first.access_token) is None
    assert auth.authenticate(db_session, second.access_token) is not None
    # A refresh token works only once.
    assert auth.rotate_refresh_token(db_session, first.refresh_token, settings) is None


def test_expired_or_revoked_refresh_token_is_refused(user_factory, login, db_session, settings):
    tokens = login(user_factory())
    session = auth.authenticate(db_session, tokens.access_token)
    session.refresh_expires_at = utcnow() - timedelta(seconds=1)
    db_session.commit()
    assert auth.rotate_refresh_token(db_session, tokens.refresh_token, settings) is None

    other = login(user_factory())
    auth.revoke_session(auth.authenticate(db_session, other.access_token))
    db_session.commit()
    assert auth.rotate_refresh_token(db_session, other.refresh_token, settings) is None


def test_revoke_all_sessions(user_factory, login, db_session) -> None:
    user = user_factory()
    a, b = login(user), login(user)
    db_session.refresh(user)
    assert auth.revoke_all_sessions(user) == 2
    db_session.commit()
    assert auth.authenticate(db_session, a.access_token) is None
    assert auth.authenticate(db_session, b.access_token) is None


def test_deleting_a_user_deletes_its_sessions(user_factory, login, db_session) -> None:
    user = user_factory()
    tokens = login(user)
    db_session.delete(user)
    db_session.commit()
    assert auth.authenticate(db_session, tokens.access_token) is None


def test_routes_need_a_configured_database(client) -> None:
    # Without DATABASE_URL, database-backed routes answer 503, never 500.
    app = client.app
    router = APIRouter()

    @router.get("/test/db")
    def needs_db(db: DbSession) -> dict[str, bool]:
        return {"ok": True}

    app.include_router(router)
    response = client.get("/test/db")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "service_unavailable"
