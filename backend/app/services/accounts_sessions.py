"""Active sessions of the signed-in user: list, revoke one, revoke all the others.

Every query is scoped by ``user_id``: a session of another user is reported as
not found, exactly like an unknown id (never 403). Token hashes never leave
this module's queries: responses only carry metadata.
"""

from __future__ import annotations

import re
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth import revoke_session
from app.core.database import utcnow
from app.core.errors import ApiError
from app.models.users import AuthSession, User
from app.schemas.auth import SessionResponse

# Checked in order; the first match wins (Edge and Opera also say "Chrome",
# Chrome also says "Safari", iPadOS desktop Safari says "Macintosh").
_BROWSERS = (
    ("CreativeStudio", "App Creative AI Studio"),
    ("Edg/", "Edge"),
    ("EdgiOS", "Edge"),
    ("OPR/", "Opera"),
    ("Firefox/", "Firefox"),
    ("FxiOS", "Firefox"),
    ("CriOS", "Chrome"),
    ("Chrome/", "Chrome"),
    ("Safari/", "Safari"),
)
_SYSTEMS = (
    ("iPhone", "iPhone"),
    ("iPad", "iPad"),
    ("Android", "Android"),
    ("Windows", "Windows"),
    ("Macintosh", "macOS"),
    ("Mac OS X", "macOS"),
    ("CrOS", "ChromeOS"),
    ("Linux", "Linux"),
)
_PRINTABLE = re.compile(r"[^\x20-\x7e]")


def device_label(user_agent: str | None) -> str:
    """A short readable label such as 'Safari on iPhone'; 'Unknown device' otherwise."""
    if not user_agent:
        return "Appareil inconnu"
    browser = next((name for marker, name in _BROWSERS if marker in user_agent), None)
    system = next((name for marker, name in _SYSTEMS if marker in user_agent), None)
    if browser and system:
        return f"{browser} sur {system}"
    if browser or system:
        return browser or system  # type: ignore[return-value]
    # Unknown client: the beginning of the User-Agent, printable characters only.
    return _PRINTABLE.sub("", user_agent.split(" ")[0])[:60] or "Appareil inconnu"


def is_live(session: AuthSession) -> bool:
    return session.revoked_at is None and session.refresh_expires_at > utcnow()


def session_response(session: AuthSession, current: AuthSession) -> SessionResponse:
    return SessionResponse(
        id=session.id,
        device_label=device_label(session.user_agent),
        user_agent=session.user_agent,
        created_at=session.created_at,
        last_used_at=session.last_used_at,
        current=session.id == current.id,
    )


def list_sessions(db: Session, user: User, current: AuthSession) -> list[SessionResponse]:
    """Live sessions of ``user`` (not revoked, refresh token not expired), current first,
    then most recently used first."""
    now = utcnow()
    rows = db.scalars(
        select(AuthSession)
        .where(
            AuthSession.user_id == user.id,
            AuthSession.revoked_at.is_(None),
            AuthSession.refresh_expires_at > now,
        )
        .order_by(AuthSession.last_used_at.desc(), AuthSession.id)
    ).all()
    items = [session_response(row, current) for row in rows]
    return sorted(items, key=lambda item: not item.current)


def session_not_found() -> ApiError:
    return ApiError(404, "session_not_found", "Cette session n'existe pas ou est terminée.")


def revoke_owned_session(db: Session, user: User, session_id: uuid.UUID) -> AuthSession:
    """Revoke one live session of ``user`` (404 otherwise). The caller commits."""
    session = db.scalar(
        select(AuthSession).where(AuthSession.id == session_id, AuthSession.user_id == user.id)
    )
    if session is None or not is_live(session):
        raise session_not_found()
    revoke_session(session)
    return session


def revoke_other_sessions(user: User, current: AuthSession) -> int:
    """Revoke every live session of ``user`` but ``current``. The caller commits."""
    revoked = 0
    for session in user.sessions:
        if session.id != current.id and session.revoked_at is None:
            revoke_session(session)
            revoked += 1
    return revoked
