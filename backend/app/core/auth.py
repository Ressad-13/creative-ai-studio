"""Session tokens shared by every track.

Opaque random bearer tokens (not JWTs), usable by browsers and the iOS app:
the client sends ``Authorization: Bearer <access token>``. Only SHA-256 hashes
are stored, so a database leak does not reveal usable tokens. An access token
lives ``access_token_ttl_minutes``; the refresh token, valid
``refresh_token_ttl_days``, is exchanged once for a new pair (rotation): a
refresh token that has already been used is no longer accepted.

Routes get the authenticated user from ``app.api.deps.CurrentUser``.
"""

from __future__ import annotations

import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.database import utcnow
from app.models.users import AuthSession, User

TOKEN_BYTES = 32


def normalize_email(email: str) -> str:
    return email.strip().lower()


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_token() -> str:
    return secrets.token_urlsafe(TOKEN_BYTES)


@dataclass(frozen=True)
class IssuedTokens:
    session_id: uuid.UUID
    access_token: str
    access_expires_at: datetime
    refresh_token: str
    refresh_expires_at: datetime


def _set_new_tokens(session: AuthSession, settings: Settings, now: datetime) -> IssuedTokens:
    access, refresh = new_token(), new_token()
    session.access_token_hash = hash_token(access)
    session.access_expires_at = now + timedelta(minutes=settings.access_token_ttl_minutes)
    session.refresh_token_hash = hash_token(refresh)
    session.refresh_expires_at = now + timedelta(days=settings.refresh_token_ttl_days)
    session.last_used_at = now
    return IssuedTokens(
        session_id=session.id,
        access_token=access,
        access_expires_at=session.access_expires_at,
        refresh_token=refresh,
        refresh_expires_at=session.refresh_expires_at,
    )


def issue_session(
    db: Session, user: User, settings: Settings, *, user_agent: str | None = None
) -> IssuedTokens:
    """Create a session for ``user``. The caller commits."""
    now = utcnow()
    session = AuthSession(
        id=uuid.uuid4(),
        user_id=user.id,
        created_at=now,
        user_agent=(user_agent or None) and user_agent[:255],
    )
    tokens = _set_new_tokens(session, settings, now)
    db.add(session)
    db.flush()
    return tokens


def authenticate(db: Session, access_token: str) -> AuthSession | None:
    """The live session of an access token, or None (unknown, expired, revoked, inactive user)."""
    session = db.scalar(
        select(AuthSession).where(AuthSession.access_token_hash == hash_token(access_token))
    )
    now = utcnow()
    if (
        session is None
        or session.revoked_at is not None
        or session.access_expires_at <= now
        or not session.user.is_active
    ):
        return None
    return session


def rotate_refresh_token(
    db: Session, refresh_token: str, settings: Settings
) -> IssuedTokens | None:
    """Exchange a refresh token for a new token pair. The caller commits.

    Returns None for an unknown, expired or revoked refresh token.
    """
    session = db.scalar(
        select(AuthSession).where(AuthSession.refresh_token_hash == hash_token(refresh_token))
    )
    now = utcnow()
    if (
        session is None
        or session.revoked_at is not None
        or session.refresh_expires_at <= now
        or not session.user.is_active
    ):
        return None
    return _set_new_tokens(session, settings, now)


def revoke_session(session: AuthSession) -> None:
    """Revoke one session (sign-out). The caller commits."""
    if session.revoked_at is None:
        session.revoked_at = utcnow()


def revoke_all_sessions(user: User) -> int:
    """Revoke every live session of ``user`` (password change, security). The caller commits."""
    now = utcnow()
    count = 0
    for session in user.sessions:
        if session.revoked_at is None:
            session.revoked_at = now
            count += 1
    return count
