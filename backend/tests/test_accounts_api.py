"""Accounts API (ACC-001, ACC-005, ACC-010) and the complete account flow."""

# The shared fixtures are imported from test_accounts_support (conftest.py is
# coordinator-owned), so their names are parameters of the tests too.
# ruff: noqa: F811

from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app.core.database import utcnow
from app.models.accounts import AccountToken, PasswordCredential
from app.models.users import AuthSession, User
from app.services.accounts_email import KIND_EMAIL_VERIFICATION, KIND_PASSWORD_RESET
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

ACCOUNT_FIELDS = {"id", "email", "display_name", "email_verified", "created_at", "version"}


def test_complete_account_flow(accounts, outbox, db_session) -> None:
    # Sign-up sends a verification email.
    response = accounts.post(
        "/api/v1/accounts",
        json={"email": "  Ada@Example.COM ", "password": PASSWORD, "display_name": " Ada "},
    )
    assert response.status_code == 201, response.text
    account = response.json()
    assert set(account) == ACCOUNT_FIELDS
    assert account["email"] == "ada@example.com"
    assert account["display_name"] == "Ada"
    assert account["email_verified"] is False
    assert account["version"] == 1
    message = outbox.last("ada@example.com", KIND_EMAIL_VERIFICATION)
    assert message is not None
    assert f"/account/verify-email?token={message.token}" in message.body

    # The password is stored as a scrypt hash, never in clear.
    stored = db_session.scalar(select(PasswordCredential.password_hash))
    assert stored.startswith("scrypt$") and PASSWORD not in stored

    # Email verification with the token from the email.
    response = accounts.post("/api/v1/accounts/email-verification", json={"token": message.token})
    assert response.status_code == 204, response.text

    # Sign-in on two devices; the User-Agent is recorded.
    first = accounts.post(
        "/api/v1/auth/sessions",
        json={"email": "ADA@example.com", "password": PASSWORD},
        headers={"User-Agent": "CreativeStudio-iOS/1.0"},
    )
    assert first.status_code == 201, first.text
    tokens = first.json()
    assert tokens["token_type"] == "bearer"
    assert tokens["account"]["email_verified"] is True
    assert tokens["account"]["version"] == 2
    session = db_session.scalar(select(AuthSession))
    assert session.user_agent == "CreativeStudio-iOS/1.0"
    other = accounts.post(
        "/api/v1/auth/sessions", json={"email": "ada@example.com", "password": PASSWORD}
    ).json()

    # Me and profile update.
    me = accounts.get("/api/v1/accounts/me", headers=bearer(tokens["access_token"]))
    assert me.status_code == 200
    assert me.json()["id"] == account["id"]
    assert me.headers["ETag"] == '"2"'
    patched = accounts.patch(
        "/api/v1/accounts/me",
        json={"display_name": "Ada L."},
        headers={**bearer(tokens["access_token"]), "If-Match": '"2"'},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["display_name"] == "Ada L."
    assert patched.json()["version"] == 3

    # Refresh: new pair; the old refresh token is refused.
    refreshed = accounts.post(
        "/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}
    )
    assert refreshed.status_code == 200, refreshed.text
    assert refreshed.json()["account"]["display_name"] == "Ada L."
    again = accounts.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert_error(again, 401, "invalid_refresh_token")
    tokens = refreshed.json()

    # Password change: the other session is revoked, this one stays.
    response = accounts.post(
        "/api/v1/accounts/me/password",
        json={"current_password": PASSWORD, "new_password": NEW_PASSWORD},
        headers=bearer(tokens["access_token"]),
    )
    assert response.status_code == 204, response.text
    assert accounts.get("/api/v1/accounts/me", headers=bearer(tokens["access_token"])).is_success
    assert (
        accounts.get("/api/v1/accounts/me", headers=bearer(other["access_token"])).status_code
        == 401
    )
    old = accounts.post(
        "/api/v1/auth/sessions", json={"email": "ada@example.com", "password": PASSWORD}
    )
    assert_error(old, 401, "invalid_credentials")

    # Sign-out.
    response = accounts.delete(
        "/api/v1/auth/sessions/current", headers=bearer(tokens["access_token"])
    )
    assert response.status_code == 204
    assert (
        accounts.get("/api/v1/accounts/me", headers=bearer(tokens["access_token"])).status_code
        == 401
    )
    refused = accounts.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert_error(refused, 401, "invalid_refresh_token")

    # Password reset by email.
    response = accounts.post("/api/v1/auth/password-reset", json={"email": "ada@example.com"})
    assert response.status_code == 202
    reset = outbox.last("ada@example.com", KIND_PASSWORD_RESET)
    assert reset is not None and f"/account/reset-password?token={reset.token}" in reset.body
    final_password = "a third password, long"
    response = accounts.post(
        "/api/v1/auth/password-reset/confirm",
        json={"token": reset.token, "new_password": final_password},
    )
    assert response.status_code == 204, response.text
    tokens = accounts.post(
        "/api/v1/auth/sessions", json={"email": "ada@example.com", "password": final_password}
    ).json()

    # Account deletion: everything is gone and the tokens are refused.
    response = accounts.post(
        "/api/v1/accounts/me/deletion",
        json={"password": final_password},
        headers=bearer(tokens["access_token"]),
    )
    assert response.status_code == 204, response.text
    db_session.expire_all()
    for model in (User, AuthSession, PasswordCredential, AccountToken):
        assert db_session.scalar(select(func.count()).select_from(model)) == 0
    assert (
        accounts.get("/api/v1/accounts/me", headers=bearer(tokens["access_token"])).status_code
        == 401
    )
    refused = accounts.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert_error(refused, 401, "invalid_refresh_token")
    signed_in = accounts.post(
        "/api/v1/auth/sessions", json={"email": "ada@example.com", "password": final_password}
    )
    assert_error(signed_in, 401, "invalid_credentials")


# --- Sign-up (ACC-001) ----------------------------------------------------------


def test_sign_up_rejects_a_used_email(accounts, sign_up) -> None:
    sign_up("ada@example.com")
    response = accounts.post(
        "/api/v1/accounts", json={"email": " ADA@example.com", "password": PASSWORD}
    )
    assert_error(response, 409, "email_taken")


def test_sign_up_defaults(sign_up) -> None:
    account = sign_up("grace@example.com")
    assert account["display_name"] == ""


@pytest.mark.parametrize(
    "body",
    [
        {"email": "not-an-email", "password": PASSWORD},
        {"email": "a@b", "password": PASSWORD},
        {"email": "a b@example.com", "password": PASSWORD},
        {"email": "a@@example.com", "password": PASSWORD},
        {"email": ".a@example.com", "password": PASSWORD},
        {"email": "a@-example.com", "password": PASSWORD},
        {"email": "a@example.123", "password": PASSWORD},
        {"email": "x" * 65 + "@example.com", "password": PASSWORD},
        {"email": "ada@example.com", "password": "short pwd"},  # 9 characters
        {"email": "ada@example.com", "password": "x" * 129},
        {"email": "ada@example.com", "password": PASSWORD, "display_name": "x" * 101},
        {"email": "ada@example.com"},
        {"password": PASSWORD},
    ],
)
def test_sign_up_validation(accounts, body) -> None:
    assert_error(accounts.post("/api/v1/accounts", json=body), 422, "validation_error")


def test_sign_up_password_length_bounds(accounts) -> None:
    assert (
        accounts.post(
            "/api/v1/accounts", json={"email": "a@example.com", "password": "x" * 10}
        ).status_code
        == 201
    )
    assert (
        accounts.post(
            "/api/v1/accounts", json={"email": "b@example.com", "password": "é" * 128}
        ).status_code
        == 201
    )


def test_sign_up_is_rate_limited(accounts) -> None:
    for index in range(10):
        response = accounts.post(
            "/api/v1/accounts", json={"email": f"u{index}@example.com", "password": PASSWORD}
        )
        assert response.status_code == 201
    response = accounts.post(
        "/api/v1/accounts", json={"email": "u10@example.com", "password": PASSWORD}
    )
    assert_error(response, 429, "too_many_requests")
    assert int(response.headers["Retry-After"]) > 0


# --- Me (ACC-002) ---------------------------------------------------------------


def test_me_requires_authentication(accounts) -> None:
    assert_error(accounts.get("/api/v1/accounts/me"), 401, "unauthorized")
    assert_error(accounts.get("/api/v1/accounts/me", headers=bearer("nope")), 401, "unauthorized")
    assert_error(accounts.patch("/api/v1/accounts/me", json={}), 401, "unauthorized")


def test_me_returns_only_the_callers_account(accounts, user_factory, auth_headers) -> None:
    ada = user_factory("ada@example.com", display_name="Ada")
    user_factory("grace@example.com", display_name="Grace")
    body = accounts.get("/api/v1/accounts/me", headers=auth_headers(ada)).json()
    assert body["email"] == "ada@example.com" and body["display_name"] == "Ada"


def test_patch_me_versions(accounts, user_factory, auth_headers) -> None:
    headers = auth_headers(user_factory("ada@example.com"))
    response = accounts.patch(
        "/api/v1/accounts/me", json={"display_name": "A"}, headers={**headers, "If-Match": "5"}
    )
    assert_error(response, 409, "version_conflict")
    assert response.json()["error"]["current_version"] == 1
    response = accounts.patch("/api/v1/accounts/me", json={"display_name": "A"}, headers=headers)
    assert response.json()["version"] == 2
    response = accounts.patch(
        "/api/v1/accounts/me", json={"display_name": "B"}, headers={**headers, "If-Match": 'W/"2"'}
    )
    assert response.status_code == 200 and response.json()["version"] == 3
    assert response.headers["ETag"] == '"3"'
    # No field: nothing changes.
    response = accounts.patch("/api/v1/accounts/me", json={}, headers=headers)
    assert response.json()["version"] == 3


def test_patch_me_validation(accounts, user_factory, auth_headers) -> None:
    headers = auth_headers(user_factory())
    response = accounts.patch(
        "/api/v1/accounts/me", json={"display_name": "x" * 101}, headers=headers
    )
    assert_error(response, 422, "validation_error")
    response = accounts.patch(
        "/api/v1/accounts/me", json={"display_name": "x"}, headers={**headers, "If-Match": "abc"}
    )
    assert_error(response, 422, "validation_error")


# --- Password change -------------------------------------------------------------


def test_change_password_errors(accounts, sign_up, sign_in) -> None:
    sign_up()
    headers = bearer(sign_in()["access_token"])
    url = "/api/v1/accounts/me/password"
    response = accounts.post(
        url,
        json={"current_password": "wrong password", "new_password": NEW_PASSWORD},
        headers=headers,
    )
    assert_error(response, 401, "invalid_credentials")
    response = accounts.post(
        url, json={"current_password": PASSWORD, "new_password": "short"}, headers=headers
    )
    assert_error(response, 422, "validation_error")
    response = accounts.post(url, json={"current_password": PASSWORD, "new_password": NEW_PASSWORD})
    assert_error(response, 401, "unauthorized")


def test_password_checks_of_a_signed_in_user_are_limited(accounts, sign_up, sign_in) -> None:
    sign_up()
    headers = bearer(sign_in()["access_token"])
    for _ in range(10):
        response = accounts.post(
            "/api/v1/accounts/me/deletion", json={"password": "wrong password"}, headers=headers
        )
        assert_error(response, 401, "invalid_credentials")
    response = accounts.post(
        "/api/v1/accounts/me/deletion", json={"password": PASSWORD}, headers=headers
    )
    assert_error(response, 429, "too_many_attempts")
    assert "Retry-After" in response.headers


# --- Deletion (ACC-010) -----------------------------------------------------------


def test_delete_account_errors(accounts, sign_up, sign_in, db_session) -> None:
    sign_up()
    headers = bearer(sign_in()["access_token"])
    response = accounts.post(
        "/api/v1/accounts/me/deletion", json={"password": "wrong password"}, headers=headers
    )
    assert_error(response, 401, "invalid_credentials")
    assert_error(
        accounts.post("/api/v1/accounts/me/deletion", json={}, headers=headers),
        422,
        "validation_error",
    )
    assert_error(
        accounts.post("/api/v1/accounts/me/deletion", json={"password": PASSWORD}),
        401,
        "unauthorized",
    )
    assert db_session.scalar(select(func.count()).select_from(User)) == 1


def test_delete_account_keeps_other_users(accounts, sign_up, sign_in, db_session) -> None:
    sign_up("ada@example.com")
    sign_up("grace@example.com")
    grace = sign_in("grace@example.com")
    ada = sign_in("ada@example.com")
    response = accounts.post(
        "/api/v1/accounts/me/deletion",
        json={"password": PASSWORD},
        headers=bearer(ada["access_token"]),
    )
    assert response.status_code == 204
    me = accounts.get("/api/v1/accounts/me", headers=bearer(grace["access_token"]))
    assert me.json()["email"] == "grace@example.com"
    db_session.expire_all()
    assert db_session.scalar(select(func.count()).select_from(PasswordCredential)) == 1


# --- Email verification (ACC-005) -------------------------------------------------


def test_email_verification_token_is_single_use(accounts, outbox, sign_up) -> None:
    sign_up()
    token = outbox.last(kind=KIND_EMAIL_VERIFICATION).token
    url = "/api/v1/accounts/email-verification"
    assert accounts.post(url, json={"token": token}).status_code == 204
    assert_error(accounts.post(url, json={"token": token}), 400, "invalid_token")
    assert_error(accounts.post(url, json={"token": "unknown"}), 400, "invalid_token")
    assert_error(accounts.post(url, json={"token": ""}), 422, "validation_error")


def test_email_verification_token_expires(accounts, outbox, sign_up, db_session) -> None:
    sign_up()
    token = outbox.last(kind=KIND_EMAIL_VERIFICATION).token
    record = db_session.scalar(select(AccountToken))
    assert (
        timedelta(hours=23, minutes=59)
        < record.expires_at - record.created_at
        <= timedelta(hours=24)
    )
    record.expires_at = utcnow() - timedelta(seconds=1)
    db_session.commit()
    response = accounts.post("/api/v1/accounts/email-verification", json={"token": token})
    assert_error(response, 400, "invalid_token")


def test_reset_token_cannot_verify_email(accounts, outbox, sign_up) -> None:
    sign_up()
    accounts.post("/api/v1/auth/password-reset", json={"email": "ada@example.com"})
    token = outbox.last(kind=KIND_PASSWORD_RESET).token
    response = accounts.post("/api/v1/accounts/email-verification", json={"token": token})
    assert_error(response, 400, "invalid_token")


def test_resend_verification_email(accounts, outbox, sign_up, sign_in) -> None:
    sign_up()
    first = outbox.last(kind=KIND_EMAIL_VERIFICATION).token
    headers = bearer(sign_in()["access_token"])
    response = accounts.post("/api/v1/accounts/me/verification-email", headers=headers)
    assert response.status_code == 204
    second = outbox.last(kind=KIND_EMAIL_VERIFICATION).token
    assert second != first
    url = "/api/v1/accounts/email-verification"
    # The new link replaces the old one.
    assert_error(accounts.post(url, json={"token": first}), 400, "invalid_token")
    assert accounts.post(url, json={"token": second}).status_code == 204
    me = accounts.get("/api/v1/accounts/me", headers=headers).json()
    assert me["email_verified"] is True
    # Already verified: nothing is sent.
    count = len(outbox.messages)
    assert (
        accounts.post("/api/v1/accounts/me/verification-email", headers=headers).status_code == 204
    )
    assert len(outbox.messages) == count
    assert_error(accounts.post("/api/v1/accounts/me/verification-email"), 401, "unauthorized")


def test_resend_verification_email_is_rate_limited(accounts, outbox, sign_up, sign_in) -> None:
    sign_up()
    headers = bearer(sign_in()["access_token"])
    for _ in range(5):
        assert (
            accounts.post("/api/v1/accounts/me/verification-email", headers=headers).status_code
            == 204
        )
    response = accounts.post("/api/v1/accounts/me/verification-email", headers=headers)
    assert_error(response, 429, "too_many_requests")
    assert len(outbox.messages) == 6  # sign-up plus five resends


def test_email_verification_is_rate_limited(accounts) -> None:
    url = "/api/v1/accounts/email-verification"
    for _ in range(20):
        assert_error(accounts.post(url, json={"token": "unknown"}), 400, "invalid_token")
    assert_error(accounts.post(url, json={"token": "unknown"}), 429, "too_many_requests")
