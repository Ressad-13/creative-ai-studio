"""Auth API: sign-in, refresh, sign-out (ACC-002, ACC-003), password reset (ACC-006),
brute-force protection (ACC-014)."""

# The shared fixtures are imported from test_accounts_support (conftest.py is
# coordinator-owned), so their names are parameters of the tests too.
# ruff: noqa: F811

from datetime import timedelta

from sqlalchemy import select

from app.core.database import utcnow
from app.core.rate_limit import MemoryRateLimiter
from app.models.accounts import AccountToken, PasswordCredential
from app.models.users import AuthSession
from app.services import accounts_passwords
from app.services.accounts_email import KIND_PASSWORD_RESET
from app.services.accounts_passwords import PasswordHasher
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

SESSIONS = "/api/v1/auth/sessions"


# --- Sign-in ----------------------------------------------------------------------


def test_sign_in_returns_tokens_and_account(accounts, sign_up) -> None:
    account = sign_up()
    response = accounts.post(SESSIONS, json={"email": "ada@example.com", "password": PASSWORD})
    assert response.status_code == 201
    body = response.json()
    assert set(body) == {
        "access_token",
        "token_type",
        "access_expires_at",
        "refresh_token",
        "refresh_expires_at",
        "account",
    }
    assert body["account"] == account
    assert body["access_token"] != body["refresh_token"]
    me = accounts.get("/api/v1/accounts/me", headers=bearer(body["access_token"]))
    assert me.json()["id"] == account["id"]


def test_wrong_password_and_unknown_email_answer_the_same(accounts, sign_up) -> None:
    sign_up()
    wrong = accounts.post(SESSIONS, json={"email": "ada@example.com", "password": "wrong pass"})
    unknown = accounts.post(SESSIONS, json={"email": "nobody@example.com", "password": PASSWORD})
    assert_error(wrong, 401, "invalid_credentials")
    assert_error(unknown, 401, "invalid_credentials")
    assert wrong.json() == unknown.json()


def test_unknown_email_still_computes_a_hash(accounts, monkeypatch) -> None:
    calls = []
    real = accounts_passwords._scrypt

    def counting(*args, **kwargs):
        calls.append(1)
        return real(*args, **kwargs)

    monkeypatch.setattr(accounts_passwords, "_scrypt", counting)
    accounts.post(SESSIONS, json={"email": "nobody@example.com", "password": PASSWORD})
    accounts.post(SESSIONS, json={"email": "nobody2@example.com", "password": PASSWORD})
    # The dummy hash is made once, then each attempt checks a password against it.
    assert len(calls) == 3


def test_sign_in_refuses_users_without_password_or_inactive(
    accounts, sign_up, user_factory, db_session
) -> None:
    user_factory("nopassword@example.com")
    response = accounts.post(
        SESSIONS, json={"email": "nopassword@example.com", "password": PASSWORD}
    )
    assert_error(response, 401, "invalid_credentials")
    sign_up("ada@example.com")
    from app.models.users import User

    user = db_session.scalar(select(User).where(User.email == "ada@example.com"))
    user.is_active = False
    db_session.commit()
    response = accounts.post(SESSIONS, json={"email": "ada@example.com", "password": PASSWORD})
    assert_error(response, 401, "invalid_credentials")


def test_sign_in_validation(accounts) -> None:
    assert_error(accounts.post(SESSIONS, json={"email": "a@example.com"}), 422, "validation_error")
    assert_error(
        accounts.post(SESSIONS, json={"email": "", "password": PASSWORD}), 422, "validation_error"
    )


def test_sign_in_is_rate_limited_per_ip(accounts) -> None:
    # A clock-aligned window can reset between two slow requests on a busy runner:
    # pin the clock in the middle of a window so the 21 attempts share it.
    accounts.app.state.rate_limiter = MemoryRateLimiter(clock=lambda: 1_000_000_030.0)
    for index in range(20):
        response = accounts.post(
            SESSIONS, json={"email": f"u{index}@example.com", "password": PASSWORD}
        )
        assert_error(response, 401, "invalid_credentials")
    response = accounts.post(SESSIONS, json={"email": "u20@example.com", "password": PASSWORD})
    assert_error(response, 429, "too_many_requests")
    assert int(response.headers["Retry-After"]) > 0


def test_sign_in_locks_an_email_after_repeated_failures(accounts, sign_up) -> None:
    sign_up("ada@example.com")
    sign_up("grace@example.com")
    for _ in range(10):
        response = accounts.post(
            SESSIONS, json={"email": "Ada@example.com", "password": "wrong pass"}
        )
        assert_error(response, 401, "invalid_credentials")
    # Even the right password is refused while the address is locked.
    response = accounts.post(SESSIONS, json={"email": "ada@example.com", "password": PASSWORD})
    assert_error(response, 429, "too_many_attempts")
    assert int(response.headers["Retry-After"]) > 0
    # Other addresses are not affected.
    response = accounts.post(SESSIONS, json={"email": "grace@example.com", "password": PASSWORD})
    assert response.status_code == 201


def test_successful_sign_ins_never_lock_an_address(accounts, sign_up) -> None:
    # Only failures count: a user signing in often (or an attacker replaying the
    # right password) cannot lock the account.
    sign_up("ada@example.com")
    for _ in range(12):
        response = accounts.post(SESSIONS, json={"email": "ada@example.com", "password": PASSWORD})
        assert response.status_code == 201


def test_unknown_emails_are_locked_too(accounts) -> None:
    for _ in range(10):
        accounts.post(SESSIONS, json={"email": "nobody@example.com", "password": "wrong pass"})
    response = accounts.post(SESSIONS, json={"email": "nobody@example.com", "password": "x"})
    assert_error(response, 429, "too_many_attempts")


def test_sign_in_upgrades_old_password_hashes(accounts, app, sign_up, db_session) -> None:
    sign_up()
    old_hash = db_session.scalar(select(PasswordCredential.password_hash))
    assert old_hash.startswith("scrypt$16$1$1$")
    app.state.password_hasher = PasswordHasher.insecure_for_tests(n=32)
    accounts.post(SESSIONS, json={"email": "ada@example.com", "password": PASSWORD})
    db_session.expire_all()
    new_hash = db_session.scalar(select(PasswordCredential.password_hash))
    assert new_hash.startswith("scrypt$32$1$1$")
    response = accounts.post(SESSIONS, json={"email": "ada@example.com", "password": PASSWORD})
    assert response.status_code == 201


# --- Refresh and sign-out (ACC-003) ------------------------------------------------


def test_refresh_errors(accounts, sign_up, sign_in, db_session) -> None:
    url = "/api/v1/auth/refresh"
    assert_error(
        accounts.post(url, json={"refresh_token": "unknown"}), 401, "invalid_refresh_token"
    )
    assert_error(accounts.post(url, json={}), 422, "validation_error")
    sign_up()
    tokens = sign_in()
    session = db_session.scalar(select(AuthSession))
    session.refresh_expires_at = utcnow() - timedelta(seconds=1)
    db_session.commit()
    response = accounts.post(url, json={"refresh_token": tokens["refresh_token"]})
    assert_error(response, 401, "invalid_refresh_token")


def test_refresh_invalidates_the_previous_access_token(accounts, sign_up, sign_in) -> None:
    sign_up()
    tokens = sign_in()
    new = accounts.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert new.status_code == 200
    old_me = accounts.get("/api/v1/accounts/me", headers=bearer(tokens["access_token"]))
    assert old_me.status_code == 401
    new_me = accounts.get("/api/v1/accounts/me", headers=bearer(new.json()["access_token"]))
    assert new_me.status_code == 200


def test_refresh_is_rate_limited(accounts) -> None:
    for _ in range(60):
        accounts.post("/api/v1/auth/refresh", json={"refresh_token": "unknown"})
    response = accounts.post("/api/v1/auth/refresh", json={"refresh_token": "unknown"})
    assert_error(response, 429, "too_many_requests")


def test_sign_out_revokes_only_the_current_session(accounts, sign_up, sign_in) -> None:
    sign_up()
    first, second = sign_in(), sign_in()
    url = "/api/v1/auth/sessions/current"
    assert accounts.delete(url, headers=bearer(first["access_token"])).status_code == 204
    assert_error(accounts.delete(url, headers=bearer(first["access_token"])), 401, "unauthorized")
    assert accounts.get("/api/v1/accounts/me", headers=bearer(second["access_token"])).is_success
    assert_error(accounts.delete(url), 401, "unauthorized")


# --- Password reset (ACC-006) ------------------------------------------------------


def test_password_reset_does_not_reveal_accounts(accounts, outbox, sign_up) -> None:
    sign_up()
    count = len(outbox.messages)
    known = accounts.post("/api/v1/auth/password-reset", json={"email": "ada@example.com"})
    unknown = accounts.post("/api/v1/auth/password-reset", json={"email": "no@example.com"})
    assert known.status_code == unknown.status_code == 202
    assert known.content == unknown.content
    assert len(outbox.messages) == count + 1
    assert outbox.messages[-1].to == "ada@example.com"


def test_password_reset_revokes_all_sessions_and_verifies_email(
    accounts, outbox, sign_up, sign_in
) -> None:
    sign_up()
    tokens = sign_in()
    accounts.post("/api/v1/auth/password-reset", json={"email": "ada@example.com"})
    token = outbox.last(kind=KIND_PASSWORD_RESET).token
    url = "/api/v1/auth/password-reset/confirm"
    response = accounts.post(url, json={"token": token, "new_password": NEW_PASSWORD})
    assert response.status_code == 204
    assert (
        accounts.get("/api/v1/accounts/me", headers=bearer(tokens["access_token"])).status_code
        == 401
    )
    refused = accounts.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert_error(refused, 401, "invalid_refresh_token")
    # Single use.
    again = accounts.post(url, json={"token": token, "new_password": "yet another password"})
    assert_error(again, 400, "invalid_token")
    old = accounts.post(SESSIONS, json={"email": "ada@example.com", "password": PASSWORD})
    assert_error(old, 401, "invalid_credentials")
    account = sign_in(password=NEW_PASSWORD)["account"]
    assert account["email_verified"] is True


def test_password_reset_token_errors(accounts, outbox, sign_up, db_session) -> None:
    url = "/api/v1/auth/password-reset/confirm"
    assert_error(
        accounts.post(url, json={"token": "unknown", "new_password": NEW_PASSWORD}),
        400,
        "invalid_token",
    )
    sign_up()
    verification = outbox.last().token
    assert_error(
        accounts.post(url, json={"token": verification, "new_password": NEW_PASSWORD}),
        400,
        "invalid_token",
    )
    accounts.post("/api/v1/auth/password-reset", json={"email": "ada@example.com"})
    token = outbox.last(kind=KIND_PASSWORD_RESET).token
    assert_error(
        accounts.post(url, json={"token": token, "new_password": "short"}), 422, "validation_error"
    )
    record = db_session.scalar(select(AccountToken).where(AccountToken.purpose == "password_reset"))
    assert timedelta(minutes=59) < record.expires_at - record.created_at <= timedelta(hours=1)
    record.expires_at = utcnow() - timedelta(seconds=1)
    db_session.commit()
    response = accounts.post(url, json={"token": token, "new_password": NEW_PASSWORD})
    assert_error(response, 400, "invalid_token")


def test_a_new_reset_link_replaces_the_previous_one(accounts, outbox, sign_up) -> None:
    sign_up()
    accounts.post("/api/v1/auth/password-reset", json={"email": "ada@example.com"})
    first = outbox.last(kind=KIND_PASSWORD_RESET).token
    accounts.post("/api/v1/auth/password-reset", json={"email": "ada@example.com"})
    second = outbox.last(kind=KIND_PASSWORD_RESET).token
    url = "/api/v1/auth/password-reset/confirm"
    assert_error(
        accounts.post(url, json={"token": first, "new_password": NEW_PASSWORD}),
        400,
        "invalid_token",
    )
    assert (
        accounts.post(url, json={"token": second, "new_password": NEW_PASSWORD}).status_code == 204
    )


def test_password_reset_emails_are_limited_per_address(accounts, outbox, sign_up) -> None:
    sign_up()
    count = len(outbox.messages)
    for _ in range(5):
        response = accounts.post("/api/v1/auth/password-reset", json={"email": "ada@example.com"})
        assert response.status_code == 202
    assert len(outbox.messages) == count + 3


def test_password_reset_is_rate_limited(accounts) -> None:
    url = "/api/v1/auth/password-reset"
    for index in range(10):
        assert accounts.post(url, json={"email": f"u{index}@example.com"}).status_code == 202
    assert_error(accounts.post(url, json={"email": "x@example.com"}), 429, "too_many_requests")
    assert_error(accounts.post(url, json={"email": "invalid"}), 429, "too_many_requests")


def test_password_reset_validation(accounts) -> None:
    response = accounts.post("/api/v1/auth/password-reset", json={"email": "invalid"})
    assert_error(response, 422, "validation_error")


def test_password_reset_confirm_is_rate_limited(accounts) -> None:
    url = "/api/v1/auth/password-reset/confirm"
    body = {"token": "unknown", "new_password": NEW_PASSWORD}
    for _ in range(20):
        assert_error(accounts.post(url, json=body), 400, "invalid_token")
    assert_error(accounts.post(url, json=body), 429, "too_many_requests")
