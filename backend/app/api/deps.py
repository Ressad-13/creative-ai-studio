"""Request-scoped dependencies shared by every route module.

The settings, the health cache, the database and the rate limiter belong to
the application instance (``app.state``), set once by ``create_app``. Tests can
override these functions with ``app.dependency_overrides``.

Shared interfaces for the tracks (PARALLEL_DEVELOPMENT.md):

* ``DbSession``: a SQLAlchemy session; the route commits its own changes.
* ``CurrentUser`` / ``CurrentSession``: the authenticated user and session, or 401.
* ``rate_limit(name, limit, window_seconds)``: a dependency answering 429.
"""

from typing import Annotated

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
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "The database is not configured.")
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
        raise _unauthorized("Authentication required.")
    session = authenticate(db, credentials.credentials)
    if session is None:
        raise _unauthorized("Invalid or expired access token.")
    return session


CurrentSession = Annotated[AuthSession, Depends(current_session)]


def current_user(session: CurrentSession) -> User:
    return session.user


CurrentUser = Annotated[User, Depends(current_user)]


def rate_limit(name: str, *, limit: int, window_seconds: int):
    """Dependency limiting each client IP to ``limit`` requests per window for ``name``."""

    def dependency(
        request: Request, limiter: Annotated[RateLimiter, Depends(get_rate_limiter)]
    ) -> None:
        client = request.client.host if request.client else "unknown"
        result = limiter.hit(f"{name}:{client}", limit, window_seconds)
        if not result.allowed:
            raise HTTPException(
                status.HTTP_429_TOO_MANY_REQUESTS,
                "Too many requests. Try again later.",
                headers={"Retry-After": str(result.retry_after_seconds)},
            )

    return Depends(dependency)
