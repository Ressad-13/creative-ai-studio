"""Active sessions: list, revoke one, sign out everywhere else (isolation, no tokens)."""

# ruff: noqa: F811

import uuid
from datetime import timedelta

import pytest

from app.core.database import utcnow
from app.models.users import AuthSession
from app.services.accounts_sessions import device_label
from tests.test_accounts_support import (  # noqa: F401 (fixtures)
    NEW_PASSWORD,
    PASSWORD,
    accounts,
    assert_error,
    bearer,
    outbox,
    sign_in,
    sign_up,
)

IPHONE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
)
WINDOWS_CHROME = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0 Safari/537.36"
)
SESSION_FIELDS = {"id", "device_label", "user_agent", "created_at", "last_used_at", "current"}


@pytest.mark.parametrize(
    ("user_agent", "label"),
    [
        (IPHONE, "Safari sur iPhone"),
        (WINDOWS_CHROME, "Chrome sur Windows"),
        (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Gecko/20100101 Firefox/133.0",
            "Firefox sur macOS",
        ),
        ("Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36 Edg/131.0", "Edge sur Windows"),
        ("CreativeStudio-iOS/1.0 (iPhone)", "App Creative AI Studio sur iPhone"),
        ("curl/8.5.0", "curl/8.5.0"),
        ("", "Appareil inconnu"),
        (None, "Appareil inconnu"),
    ],
)
def test_device_label(user_agent, label) -> None:
    assert device_label(user_agent) == label


def test_list_sessions_shows_metadata_only(accounts, sign_up, sign_in) -> None:
    sign_up()
    phone = sign_in(**{"User-Agent": IPHONE})
    laptop = sign_in(**{"User-Agent": WINDOWS_CHROME})
    response = accounts.get("/api/v1/auth/sessions", headers=bearer(laptop["access_token"]))
    assert response.status_code == 200, response.text
    items = response.json()["items"]
    assert len(items) == 2
    assert all(set(item) == SESSION_FIELDS for item in items)
    assert items[0]["current"] is True and items[1]["current"] is False
    assert items[0]["device_label"] == "Chrome sur Windows"
    assert items[1]["device_label"] == "Safari sur iPhone"
    assert items[1]["user_agent"] == IPHONE
    # No token, no hash anywhere in the answer.
    for secret in (phone["access_token"], phone["refresh_token"], laptop["access_token"]):
        assert secret not in response.text
    assert "hash" not in response.text


def test_list_hides_ended_sessions_and_other_users(accounts, sign_up, sign_in, db_session) -> None:
    sign_up()
    sign_up("bob@example.com")
    current, signed_out, expired = sign_in(), sign_in(), sign_in()
    bob = sign_in("bob@example.com")
    expired_row = db_session.get(AuthSession, _session_id(accounts, expired))
    expired_row.refresh_expires_at = utcnow() - timedelta(seconds=1)
    db_session.commit()
    accounts.delete("/api/v1/auth/sessions/current", headers=bearer(signed_out["access_token"]))
    response = accounts.get("/api/v1/auth/sessions", headers=bearer(current["access_token"]))
    assert [item["current"] for item in response.json()["items"]] == [True]
    bob_items = accounts.get("/api/v1/auth/sessions", headers=bearer(bob["access_token"])).json()
    assert len(bob_items["items"]) == 1
    # An expired session cannot be revoked either: it has already ended.
    gone = accounts.delete(
        f"/api/v1/auth/sessions/{expired_row.id}", headers=bearer(current["access_token"])
    )
    assert_error(gone, 404, "session_not_found")


def _session_id(accounts, tokens) -> uuid.UUID:
    items = accounts.get("/api/v1/auth/sessions", headers=bearer(tokens["access_token"])).json()
    return uuid.UUID(next(item["id"] for item in items["items"] if item["current"]))


def test_revoke_one_session(accounts, sign_up, sign_in) -> None:
    sign_up()
    phone = sign_in()
    laptop = sign_in()
    phone_id = _session_id(accounts, phone)
    response = accounts.delete(
        f"/api/v1/auth/sessions/{phone_id}", headers=bearer(laptop["access_token"])
    )
    assert response.status_code == 204, response.text
    # The phone's access and refresh tokens stop working; the laptop stays signed in.
    assert (
        accounts.get("/api/v1/accounts/me", headers=bearer(phone["access_token"])).status_code
        == 401
    )
    refreshed = accounts.post(
        "/api/v1/auth/refresh", json={"refresh_token": phone["refresh_token"]}
    )
    assert_error(refreshed, 401, "invalid_refresh_token")
    assert (
        accounts.get("/api/v1/accounts/me", headers=bearer(laptop["access_token"])).status_code
        == 200
    )
    # Revoking it again: it has ended.
    again = accounts.delete(
        f"/api/v1/auth/sessions/{phone_id}", headers=bearer(laptop["access_token"])
    )
    assert_error(again, 404, "session_not_found")


def test_revoke_the_current_session_signs_out(accounts, sign_up, sign_in) -> None:
    sign_up()
    tokens = sign_in()
    current = _session_id(accounts, tokens)
    response = accounts.delete(
        f"/api/v1/auth/sessions/{current}", headers=bearer(tokens["access_token"])
    )
    assert response.status_code == 204
    assert (
        accounts.get("/api/v1/accounts/me", headers=bearer(tokens["access_token"])).status_code
        == 401
    )


def test_a_user_cannot_revoke_another_users_session(accounts, sign_up, sign_in) -> None:
    sign_up()
    sign_up("bob@example.com")
    ada = sign_in()
    bob = sign_in("bob@example.com")
    bob_id = _session_id(accounts, bob)
    for session_id in (bob_id, uuid.uuid4()):
        response = accounts.delete(
            f"/api/v1/auth/sessions/{session_id}", headers=bearer(ada["access_token"])
        )
        assert_error(response, 404, "session_not_found")
    assert (
        accounts.get("/api/v1/accounts/me", headers=bearer(bob["access_token"])).status_code == 200
    )
    # Bob's session is never listed for Ada.
    ada_items = accounts.get("/api/v1/auth/sessions", headers=bearer(ada["access_token"])).json()
    assert str(bob_id) not in {item["id"] for item in ada_items["items"]}


def test_sign_out_everywhere_else(accounts, sign_up, sign_in) -> None:
    sign_up()
    sign_up("bob@example.com")
    first, second, current = sign_in(), sign_in(), sign_in()
    bob = sign_in("bob@example.com")
    response = accounts.delete(
        "/api/v1/auth/sessions/others", headers=bearer(current["access_token"])
    )
    assert response.status_code == 200, response.text
    assert response.json() == {"revoked": 2}
    for tokens in (first, second):
        assert (
            accounts.get("/api/v1/accounts/me", headers=bearer(tokens["access_token"])).status_code
            == 401
        )
    assert (
        accounts.get("/api/v1/accounts/me", headers=bearer(current["access_token"])).status_code
        == 200
    )
    # Other users are untouched.
    assert (
        accounts.get("/api/v1/accounts/me", headers=bearer(bob["access_token"])).status_code == 200
    )
    again = accounts.delete("/api/v1/auth/sessions/others", headers=bearer(current["access_token"]))
    assert again.json() == {"revoked": 0}


def test_password_change_revokes_the_other_sessions(accounts, sign_up, sign_in) -> None:
    sign_up()
    other, current = sign_in(), sign_in()
    response = accounts.post(
        "/api/v1/accounts/me/password",
        json={"current_password": PASSWORD, "new_password": NEW_PASSWORD},
        headers=bearer(current["access_token"]),
    )
    assert response.status_code == 204, response.text
    items = accounts.get("/api/v1/auth/sessions", headers=bearer(current["access_token"])).json()
    assert [item["current"] for item in items["items"]] == [True]
    assert (
        accounts.get("/api/v1/accounts/me", headers=bearer(other["access_token"])).status_code
        == 401
    )


def test_sessions_require_authentication(accounts) -> None:
    for method, path in (
        ("GET", "/api/v1/auth/sessions"),
        ("DELETE", "/api/v1/auth/sessions/others"),
        ("DELETE", f"/api/v1/auth/sessions/{uuid.uuid4()}"),
    ):
        assert_error(accounts.request(method, path), 401, "unauthorized")


def test_session_id_must_be_a_uuid(accounts, sign_up, sign_in) -> None:
    sign_up()
    tokens = sign_in()
    response = accounts.delete(
        "/api/v1/auth/sessions/not-a-uuid", headers=bearer(tokens["access_token"])
    )
    assert_error(response, 422, "validation_error")
