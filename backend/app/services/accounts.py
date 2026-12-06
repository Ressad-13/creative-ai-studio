"""Account flows: sign-up, profile, password change, deletion, email verification.

Routes commit; these functions only change the session (flush where needed).
"""

from __future__ import annotations

import uuid
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.auth import hash_token, new_token, revoke_session
from app.core.config import Settings
from app.core.database import utcnow
from app.core.errors import ApiError
from app.core.rate_limit import RateLimiter
from app.models.accounts import (
    PURPOSE_EMAIL_VERIFICATION,
    AccountToken,
    PasswordCredential,
)
from app.models.users import AuthSession, User
from app.schemas.accounts import AccountResponse
from app.services.accounts_context import web_app_url
from app.services.accounts_email import EmailSender, verification_email
from app.services.accounts_passwords import PasswordHasher

EMAIL_VERIFICATION_TTL = timedelta(hours=24)
PASSWORD_RESET_TTL = timedelta(hours=1)
# Password checks of a signed-in user (password change, deletion).
PASSWORD_CHECK_LIMIT = 10
PASSWORD_CHECK_WINDOW_SECONDS = 15 * 60


def account_response(user: User) -> AccountResponse:
    return AccountResponse(
        id=user.id,
        email=user.email,
        display_name=user.display_name,
        email_verified=user.email_verified_at is not None,
        created_at=user.created_at,
        version=user.version,
    )


def invalid_credentials() -> ApiError:
    return ApiError(401, "invalid_credentials", "Incorrect email or password.")


def invalid_token() -> ApiError:
    return ApiError(400, "invalid_token", "This link is invalid or has expired.")


# --- Passwords ----------------------------------------------------------------


def password_hash_of(db: Session, user_id: uuid.UUID) -> str | None:
    credential = db.get(PasswordCredential, user_id)
    return credential.password_hash if credential else None


def set_password(db: Session, user: User, password: str, hasher: PasswordHasher) -> None:
    encoded = hasher.hash(password)
    credential = db.get(PasswordCredential, user.id)
    if credential is None:
        db.add(PasswordCredential(user_id=user.id, password_hash=encoded, updated_at=utcnow()))
    else:
        credential.password_hash = encoded
        credential.updated_at = utcnow()


def check_password_of_signed_in_user(
    db: Session, user: User, password: str, hasher: PasswordHasher, limiter: RateLimiter
) -> None:
    """Raise 429 after too many failed checks for this user, 401 when the password is wrong."""
    key = f"accounts_password_check:{user.id}"
    result = limiter.peek(key, PASSWORD_CHECK_LIMIT, PASSWORD_CHECK_WINDOW_SECONDS)
    if not result.allowed:
        raise ApiError(
            429,
            "too_many_attempts",
            "Too many attempts. Try again later.",
            headers={"Retry-After": str(result.retry_after_seconds)},
        )
    if not hasher.verify(password, password_hash_of(db, user.id)):
        limiter.hit(key, PASSWORD_CHECK_LIMIT, PASSWORD_CHECK_WINDOW_SECONDS)
        raise invalid_credentials()


# --- One-time tokens ----------------------------------------------------------


def issue_account_token(db: Session, user: User, purpose: str, ttl: timedelta) -> str:
    """Create a single-use token; earlier unused tokens of the same purpose stop working."""
    now = utcnow()
    db.execute(
        update(AccountToken)
        .where(
            AccountToken.user_id == user.id,
            AccountToken.purpose == purpose,
            AccountToken.used_at.is_(None),
        )
        .values(used_at=now)
    )
    token = new_token()
    db.add(
        AccountToken(
            id=uuid.uuid4(),
            user_id=user.id,
            purpose=purpose,
            token_hash=hash_token(token),
            created_at=now,
            expires_at=now + ttl,
        )
    )
    db.flush()
    return token


def consume_account_token(db: Session, token: str, purpose: str) -> User:
    """Mark a valid token as used and return its user, or raise 400 invalid_token."""
    record = db.scalar(
        select(AccountToken)
        .where(AccountToken.token_hash == hash_token(token), AccountToken.purpose == purpose)
        .with_for_update()
    )
    now = utcnow()
    if record is None or record.used_at is not None or record.expires_at <= now:
        raise invalid_token()
    user = db.get(User, record.user_id)
    if user is None or not user.is_active:
        raise invalid_token()
    record.used_at = now
    return user


# --- Flows --------------------------------------------------------------------


def send_verification_email(
    db: Session, user: User, sender: EmailSender, settings: Settings
) -> None:
    token = issue_account_token(db, user, PURPOSE_EMAIL_VERIFICATION, EMAIL_VERIFICATION_TTL)
    sender.send(verification_email(user.email, token, web_app_url(settings)))


def create_account(
    db: Session,
    *,
    email: str,
    password: str,
    display_name: str,
    hasher: PasswordHasher,
    sender: EmailSender,
    settings: Settings,
) -> User:
    """Create a user with a password and send the verification email. Commits."""
    if db.scalar(select(User.id).where(User.email == email)) is not None:
        raise ApiError(409, "email_taken", "An account already exists with this email address.")
    now = utcnow()
    user = User(
        id=uuid.uuid4(),
        email=email,
        display_name=display_name,
        created_at=now,
        updated_at=now,
        version=1,
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:  # created concurrently
        db.rollback()
        raise ApiError(
            409, "email_taken", "An account already exists with this email address."
        ) from None
    set_password(db, user, password, hasher)
    token = issue_account_token(db, user, PURPOSE_EMAIL_VERIFICATION, EMAIL_VERIFICATION_TTL)
    db.commit()
    # Sent after the commit: no email for an account that was not created.
    sender.send(verification_email(user.email, token, web_app_url(settings)))
    return user


def parse_if_match(value: str | None) -> int | None:
    if value is None:
        return None
    text = value.strip()
    if text.startswith("W/"):
        text = text[2:]
    text = text.strip('"')
    if not text.isdigit():
        raise ApiError(422, "validation_error", "If-Match must be a version number.")
    return int(text)


def update_profile(user: User, *, display_name: str | None, if_match: int | None) -> None:
    if if_match is not None and if_match != user.version:
        raise ApiError(
            409,
            "version_conflict",
            "The account was changed elsewhere. Reload it and try again.",
            current_version=user.version,
        )
    if display_name is not None:
        user.display_name = display_name
        user.version += 1


def change_password(
    db: Session,
    user: User,
    current: AuthSession,
    *,
    new_password: str,
    hasher: PasswordHasher,
) -> int:
    """Set a new password and revoke every other session; returns how many were revoked."""
    set_password(db, user, new_password, hasher)
    revoked = 0
    for session in user.sessions:
        if session.id != current.id and session.revoked_at is None:
            revoke_session(session)
            revoked += 1
    return revoked


def verify_email(db: Session, token: str) -> User:
    user = consume_account_token(db, token, PURPOSE_EMAIL_VERIFICATION)
    if user.email_verified_at is None:
        user.email_verified_at = utcnow()
        user.version += 1
    return user


def delete_account(db: Session, user: User) -> None:
    """Delete the user; every table referencing users.id cascades (ON DELETE CASCADE)."""
    db.delete(user)
