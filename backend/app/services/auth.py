"""Sign-in, token refresh and password reset (sessions come from app/core/auth.py)."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth import IssuedTokens, issue_session, normalize_email, revoke_all_sessions
from app.core.auth import rotate_refresh_token as core_rotate_refresh_token
from app.core.config import Settings
from app.core.database import utcnow
from app.core.errors import ApiError
from app.core.rate_limit import RateLimiter
from app.models.accounts import PURPOSE_PASSWORD_RESET
from app.models.users import AuthSession, User
from app.services.accounts import (
    PASSWORD_RESET_TTL,
    consume_account_token,
    invalid_credentials,
    issue_account_token,
    password_hash_of,
    set_password,
)
from app.services.accounts_context import web_app_url
from app.services.accounts_email import EmailSender, password_reset_email
from app.services.accounts_passwords import PasswordHasher

# Brute-force protection per email address (ACC-014), on top of the per-IP
# limit of the route: after SIGN_IN_EMAIL_LIMIT failed sign-ins for one address in
# the window, the address is locked until the window ends; a locked address is
# not tested at all. Only failures count, so successful sign-ins never lock an
# account.
SIGN_IN_EMAIL_LIMIT = 10
SIGN_IN_EMAIL_WINDOW_SECONDS = 15 * 60
# Reset emails per address and window; more requests still answer 202.
RESET_EMAIL_LIMIT = 3
RESET_EMAIL_WINDOW_SECONDS = 60 * 60


def sign_in(
    db: Session,
    *,
    email: str,
    password: str,
    user_agent: str | None,
    hasher: PasswordHasher,
    limiter: RateLimiter,
    settings: Settings,
) -> tuple[User, IssuedTokens]:
    email = normalize_email(email)
    lockout_key = f"auth_sign_in_email:{email}"
    result = limiter.peek(lockout_key, SIGN_IN_EMAIL_LIMIT, SIGN_IN_EMAIL_WINDOW_SECONDS)
    if not result.allowed:
        raise ApiError(
            429,
            "too_many_attempts",
            "Trop de tentatives de connexion pour ce compte. Réessaie plus tard.",
            headers={"Retry-After": str(result.retry_after_seconds)},
        )
    user = db.scalar(select(User).where(User.email == email))
    encoded = password_hash_of(db, user.id) if user is not None else None
    # Unknown user: a dummy hash is checked so the answer takes as long.
    if not hasher.verify(password, encoded) or user is None or not user.is_active:
        limiter.hit(lockout_key, SIGN_IN_EMAIL_LIMIT, SIGN_IN_EMAIL_WINDOW_SECONDS)
        raise invalid_credentials()
    assert encoded is not None
    if hasher.needs_rehash(encoded):
        set_password(db, user, password, hasher)
    tokens = issue_session(db, user, settings, user_agent=user_agent)
    return user, tokens


def refresh(db: Session, refresh_token: str, settings: Settings) -> tuple[User, IssuedTokens]:
    tokens = core_rotate_refresh_token(db, refresh_token, settings)
    if tokens is None:
        raise ApiError(
            401,
            "invalid_refresh_token",
            ("Le jeton de renouvellement est invalide, expiré ou déjà utilisé."),
        )
    session = db.get(AuthSession, tokens.session_id)
    assert session is not None
    return session.user, tokens


def request_password_reset(
    db: Session, email: str, *, sender: EmailSender, limiter: RateLimiter, settings: Settings
) -> None:
    """Send a reset link if an active account exists; the caller always answers 202."""
    user = db.scalar(select(User).where(User.email == email))
    if user is None or not user.is_active:
        return
    if not limiter.hit(
        f"auth_reset_email:{email}", RESET_EMAIL_LIMIT, RESET_EMAIL_WINDOW_SECONDS
    ).allowed:
        return
    token = issue_account_token(db, user, PURPOSE_PASSWORD_RESET, PASSWORD_RESET_TTL)
    db.commit()
    sender.send(password_reset_email(user.email, token, web_app_url(settings)))


def confirm_password_reset(
    db: Session, token: str, new_password: str, *, hasher: PasswordHasher
) -> User:
    """Set the new password and revoke every session. The caller commits."""
    user, _ = consume_account_token(db, token, PURPOSE_PASSWORD_RESET)
    set_password(db, user, new_password, hasher)
    revoke_all_sessions(user)
    # The link was received at this address: it is proven to be the user's.
    if user.email_verified_at is None:
        user.email_verified_at = utcnow()
        user.version += 1
    return user
