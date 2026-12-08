"""Email change: password check, link to the new address, confirmation, notices."""

# ruff: noqa: F811

from datetime import timedelta

from sqlalchemy import select

from app.core.database import utcnow
from app.models.accounts import PURPOSE_EMAIL_CHANGE, AccountToken
from app.models.users import User
from app.services.accounts_email import (
    KIND_EMAIL_CHANGE,
    KIND_EMAIL_CHANGE_UNAVAILABLE,
    KIND_EMAIL_CHANGED_NOTICE,
    KIND_EMAIL_VERIFICATION,
    KIND_PASSWORD_RESET,
)
from tests.test_accounts_support import (  # noqa: F401 (fixtures)
    PASSWORD,
    accounts,
    assert_error,
    bearer,
    outbox,
    sign_in,
    sign_up,
)

URL = "/api/v1/accounts/me/email-change"
CONFIRM = "/api/v1/accounts/email-verification"


def ask(accounts, tokens, new_email, password=PASSWORD):
    return accounts.post(
        URL,
        json={"new_email": new_email, "current_password": password},
        headers=bearer(tokens["access_token"]),
    )


def test_complete_email_change(accounts, outbox, sign_up, sign_in, db_session) -> None:
    sign_up()
    tokens = sign_in()
    response = ask(accounts, tokens, "  Ada.New@Example.ORG ")
    assert response.status_code == 202, response.text
    body = response.json()
    assert set(body) == {"new_email", "expires_at"}
    assert body["new_email"] == "ada.new@example.org"
    # The link goes to the new address only; nothing changes yet.
    message = outbox.last("ada.new@example.org", KIND_EMAIL_CHANGE)
    assert message is not None and f"/account/verify-email?token={message.token}" in message.body
    assert outbox.last("ada@example.com", KIND_EMAIL_CHANGE) is None
    me = accounts.get("/api/v1/accounts/me", headers=bearer(tokens["access_token"])).json()
    assert me["email"] == "ada@example.com"
    # Only the token hash is stored.
    record = db_session.scalar(
        select(AccountToken).where(AccountToken.purpose == PURPOSE_EMAIL_CHANGE)
    )
    assert record.new_email == "ada.new@example.org" and message.token not in record.token_hash

    confirmed = accounts.post(CONFIRM, json={"token": message.token})
    assert confirmed.status_code == 204, confirmed.text
    me = accounts.get("/api/v1/accounts/me", headers=bearer(tokens["access_token"])).json()
    assert me["email"] == "ada.new@example.org"
    assert me["email_verified"] is True
    assert me["version"] == 2
    # The previous address is told, without any link.
    notice = outbox.last("ada@example.com", KIND_EMAIL_CHANGED_NOTICE)
    assert notice is not None and "ada.new@example.org" in notice.body and notice.token == ""
    # Single use.
    assert_error(accounts.post(CONFIRM, json={"token": message.token}), 400, "invalid_token")
    # Sign-in works with the new address only.
    accounts.post(
        "/api/v1/auth/sessions", json={"email": "ada.new@example.org", "password": PASSWORD}
    ).raise_for_status()
    old = accounts.post(
        "/api/v1/auth/sessions", json={"email": "ada@example.com", "password": PASSWORD}
    )
    assert_error(old, 401, "invalid_credentials")


def test_wrong_password_is_refused(accounts, outbox, sign_up, sign_in) -> None:
    sign_up()
    tokens = sign_in()
    assert_error(
        ask(accounts, tokens, "new@example.org", "wrong password"), 401, "invalid_credentials"
    )
    assert outbox.last("new@example.org") is None


def test_same_address_and_validation(accounts, sign_up, sign_in) -> None:
    sign_up()
    tokens = sign_in()
    assert_error(ask(accounts, tokens, "ADA@example.com"), 422, "email_unchanged")
    assert_error(ask(accounts, tokens, "not-an-email"), 422, "validation_error")
    response = accounts.post(
        URL, json={"new_email": "x@example.org"}, headers=bearer(tokens["access_token"])
    )
    assert_error(response, 422, "validation_error")


def test_requires_authentication(accounts) -> None:
    response = accounts.post(URL, json={"new_email": "x@example.org", "current_password": PASSWORD})
    assert_error(response, 401, "unauthorized")


def test_taken_address_answers_the_same_without_link(accounts, outbox, sign_up, sign_in) -> None:
    sign_up()
    sign_up("bob@example.com")
    tokens = sign_in()
    taken = ask(accounts, tokens, "bob@example.com")
    free = ask(accounts, tokens, "free@example.org")
    assert taken.status_code == free.status_code == 202
    assert set(taken.json()) == set(free.json())
    notice = outbox.last("bob@example.com", KIND_EMAIL_CHANGE_UNAVAILABLE)
    assert notice is not None and notice.token == "" and "token=" not in notice.body
    assert outbox.last("bob@example.com", KIND_EMAIL_CHANGE) is None


def test_address_taken_before_confirmation(accounts, outbox, sign_up, sign_in) -> None:
    sign_up()
    tokens = sign_in()
    ask(accounts, tokens, "late@example.org")
    link = outbox.last("late@example.org", KIND_EMAIL_CHANGE).token
    sign_up("late@example.org")  # someone signs up with it meanwhile
    assert_error(accounts.post(CONFIRM, json={"token": link}), 409, "email_taken")
    me = accounts.get("/api/v1/accounts/me", headers=bearer(tokens["access_token"])).json()
    assert me["email"] == "ada@example.com"
    # The link is spent.
    assert_error(accounts.post(CONFIRM, json={"token": link}), 400, "invalid_token")


def test_a_new_request_replaces_the_previous_link(accounts, outbox, sign_up, sign_in) -> None:
    sign_up()
    tokens = sign_in()
    ask(accounts, tokens, "first@example.org")
    first = outbox.last("first@example.org", KIND_EMAIL_CHANGE).token
    ask(accounts, tokens, "second@example.org")
    second = outbox.last("second@example.org", KIND_EMAIL_CHANGE).token
    assert_error(accounts.post(CONFIRM, json={"token": first}), 400, "invalid_token")
    assert accounts.post(CONFIRM, json={"token": second}).status_code == 204
    me = accounts.get("/api/v1/accounts/me", headers=bearer(tokens["access_token"])).json()
    assert me["email"] == "second@example.org"


def test_email_change_link_expires(accounts, outbox, sign_up, sign_in, db_session) -> None:
    sign_up()
    tokens = sign_in()
    ask(accounts, tokens, "new@example.org")
    link = outbox.last("new@example.org", KIND_EMAIL_CHANGE).token
    record = db_session.scalar(
        select(AccountToken).where(AccountToken.purpose == PURPOSE_EMAIL_CHANGE)
    )
    record.expires_at = utcnow() - timedelta(seconds=1)
    db_session.commit()
    assert_error(accounts.post(CONFIRM, json={"token": link}), 400, "invalid_token")
    assert db_session.scalar(select(User.email)) == "ada@example.com"


def test_confirmation_cancels_links_sent_to_the_old_address(
    accounts, outbox, sign_up, sign_in
) -> None:
    sign_up()
    tokens = sign_in()
    verification = outbox.last("ada@example.com", KIND_EMAIL_VERIFICATION).token
    accounts.post("/api/v1/auth/password-reset", json={"email": "ada@example.com"})
    reset = outbox.last("ada@example.com", KIND_PASSWORD_RESET).token
    ask(accounts, tokens, "new@example.org")
    accounts.post(CONFIRM, json={"token": outbox.last("new@example.org", KIND_EMAIL_CHANGE).token})
    assert_error(accounts.post(CONFIRM, json={"token": verification}), 400, "invalid_token")
    response = accounts.post(
        "/api/v1/auth/password-reset/confirm",
        json={"token": reset, "new_password": "brand new passphrase"},
    )
    assert_error(response, 400, "invalid_token")


def test_a_reset_token_cannot_confirm_an_email_change(accounts, outbox, sign_up) -> None:
    sign_up()
    accounts.post("/api/v1/auth/password-reset", json={"email": "ada@example.com"})
    reset = outbox.last("ada@example.com", KIND_PASSWORD_RESET).token
    assert_error(accounts.post(CONFIRM, json={"token": reset}), 400, "invalid_token")


def test_email_change_requests_are_limited_per_user(accounts, outbox, sign_up, sign_in) -> None:
    sign_up()
    tokens = sign_in()
    statuses = [ask(accounts, tokens, f"n{i}@example.org").status_code for i in range(6)]
    assert statuses[:5] == [202] * 5
    assert statuses[5] == 429
    assert outbox.last("n5@example.org") is None


def test_password_failures_are_limited(accounts, sign_up, sign_in) -> None:
    sign_up()
    tokens = sign_in()
    for _ in range(10):
        assert ask(accounts, tokens, "x@example.org", "wrong password").status_code == 401
    assert_error(ask(accounts, tokens, "x@example.org"), 429, "too_many_attempts")
