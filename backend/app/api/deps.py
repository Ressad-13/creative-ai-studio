"""Request-scoped dependencies shared by every route module.

The settings, the health cache, the database and the rate limiter belong to
the application instance (``app.state``), set once by ``create_app``. Tests can
override these functions with ``app.dependency_overrides``.

Shared interfaces for the tracks (PARALLEL_DEVELOPMENT.md):

* ``DbSession``: a SQLAlchemy session; the route commits its own changes.
* ``CurrentUser`` / ``CurrentSession``: the authenticated user and session, or 401.
* ``rate_limit(name, limit, window_seconds)``: a dependency answering 429.
"""

from typing import Annotated, Literal

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.auth import authenticate
from app.core.config import Settings
from app.core.database import Database
from app.core.rate_limit import RateLimiter
from app.models.users import AuthSession, User
from app.services.health import DependencyHealth


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_dependency_health(request: Request) -> DependencyHealth:
    return request.app.state.dependency_health


def get_database(request: Request) -> Database:
    database: Database | None = request.app.state.database
    if database is None:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, ("La base de données n'est pas configurée.")
        )
    return database


def get_db(database: Annotated[Database, Depends(get_database)]):
    yield from database.session()


def get_rate_limiter(request: Request) -> RateLimiter:
    return request.app.state.rate_limiter


SettingsDep = Annotated[Settings, Depends(get_app_settings)]
DependencyHealthDep = Annotated[DependencyHealth, Depends(get_dependency_health)]
DbSession = Annotated[Session, Depends(get_db)]

_bearer = HTTPBearer(auto_error=False, description="Access token from the sign-in endpoint.")


def _unauthorized(message: str) -> HTTPException:
    return HTTPException(
        status.HTTP_401_UNAUTHORIZED, message, headers={"WWW-Authenticate": "Bearer"}
    )


def current_session(
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> AuthSession:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise _unauthorized("Connexion requise.")
    session = authenticate(db, credentials.credentials)
    if session is None:
        raise _unauthorized("Jeton d'accès invalide ou expiré.")
    return session


CurrentSession = Annotated[AuthSession, Depends(current_session)]


def current_user(session: CurrentSession) -> User:
    return session.user


CurrentUser = Annotated[User, Depends(current_user)]


def rate_limit(name: str, *, limit: int, window_seconds: int, per: Literal["ip", "user"] = "ip"):
    """Dependency limiting requests for ``name`` to ``limit`` per window.

    ``per="ip"`` counts per client IP (public endpoints). ``per="user"`` counts per
    signed-in user, across all their devices and IPs; it requires a valid bearer
    token (401 otherwise, before anything is counted).
    """

    def answer(result) -> None:
        if not result.allowed:
            raise HTTPException(
                status.HTTP_429_TOO_MANY_REQUESTS,
                "Trop de demandes. Réessaie plus tard.",
                headers={"Retry-After": str(result.retry_after_seconds)},
            )

    if per == "user":

        def per_user(
            session: CurrentSession,
            limiter: Annotated[RateLimiter, Depends(get_rate_limiter)],
        ) -> None:
            answer(limiter.hit(f"{name}:user:{session.user_id}", limit, window_seconds))

        return Depends(per_user)

    def per_ip(
        request: Request, limiter: Annotated[RateLimiter, Depends(get_rate_limiter)]
    ) -> None:
        client = request.client.host if request.client else "unknown"
        answer(limiter.hit(f"{name}:{client}", limit, window_seconds))

    return Depends(per_ip)
