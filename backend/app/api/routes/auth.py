"""Authentication: sign-in, refresh, sign-out, active sessions and password reset."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response, status

from app.api.deps import (
    CurrentSession,
    CurrentUser,
    DbSession,
    SettingsDep,
    get_rate_limiter,
    rate_limit,
)
from app.core.auth import IssuedTokens, revoke_session
from app.core.rate_limit import RateLimiter
from app.models.users import User
from app.schemas.auth import (
    PasswordResetConfirm,
    PasswordResetRequest,
    RefreshRequest,
    SessionList,
    SessionsRevoked,
    SignIn,
    TokenResponse,
)
from app.schemas.errors import error_responses
from app.services import accounts_sessions as sessions_service
from app.services import auth as service
from app.services.accounts import account_response
from app.services.accounts_context import EmailSenderDep, PasswordHasherDep

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])

LimiterDep = Annotated[RateLimiter, Depends(get_rate_limiter)]


def _token_response(user: User, tokens: IssuedTokens) -> TokenResponse:
    return TokenResponse(
        access_token=tokens.access_token,
        access_expires_at=tokens.access_expires_at,
        refresh_token=tokens.refresh_token,
        refresh_expires_at=tokens.refresh_expires_at,
        account=account_response(user),
    )


@router.post(
    "/sessions",
    status_code=status.HTTP_201_CREATED,
    response_model=TokenResponse,
    responses=error_responses(401, 429),
    dependencies=[rate_limit("auth_sign_in", limit=20, window_seconds=60)],
    summary="Sign in",
    description=(
        "Exchanges an email and a password for an access token and a refresh token. 401 "
        "(code invalid_credentials) for an unknown email or a wrong password alike. 429 "
        "per client IP, and with code too_many_attempts after 10 attempts in 15 minutes "
        "for the same email address."
    ),
)
def sign_in(
    body: SignIn,
    request: Request,
    db: DbSession,
    settings: SettingsDep,
    hasher: PasswordHasherDep,
    limiter: LimiterDep,
) -> TokenResponse:
    user, tokens = service.sign_in(
        db,
        email=body.email,
        password=body.password,
        user_agent=request.headers.get("user-agent"),
        hasher=hasher,
        limiter=limiter,
        settings=settings,
    )
    db.commit()
    return _token_response(user, tokens)


@router.post(
    "/refresh",
    response_model=TokenResponse,
    responses=error_responses(401, 429),
    dependencies=[rate_limit("auth_refresh", limit=60, window_seconds=60)],
    summary="Renew the tokens",
    description=(
        "Exchanges a refresh token for a new token pair. A refresh token works once: 401 "
        "(code invalid_refresh_token) when it is unknown, expired, revoked or already used."
    ),
)
def refresh(body: RefreshRequest, db: DbSession, settings: SettingsDep) -> TokenResponse:
    user, tokens = service.refresh(db, body.refresh_token, settings)
    db.commit()
    return _token_response(user, tokens)


@router.delete(
    "/sessions/current",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(401),
    summary="Sign out",
    description="Revokes the current session: its access and refresh tokens stop working.",
)
def sign_out(session: CurrentSession, db: DbSession) -> Response:
    revoke_session(session)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/sessions",
    response_model=SessionList,
    responses=error_responses(401),
    summary="My active sessions",
    description=(
        "Lists the signed-in devices of the account (sessions neither signed out nor "
        "expired), the current one first. Tokens are never returned."
    ),
)
def list_sessions(user: CurrentUser, session: CurrentSession, db: DbSession) -> SessionList:
    return SessionList(items=sessions_service.list_sessions(db, user, session))


@router.delete(
    "/sessions/others",
    response_model=SessionsRevoked,
    responses=error_responses(401, 429),
    dependencies=[rate_limit("auth_sign_out_others", limit=20, window_seconds=900)],
    summary="Sign out everywhere else",
    description=(
        "Revokes every session of the account except the current one; answers how many "
        "were signed out."
    ),
)
def sign_out_others(user: CurrentUser, session: CurrentSession, db: DbSession) -> SessionsRevoked:
    revoked = sessions_service.revoke_other_sessions(user, session)
    db.commit()
    return SessionsRevoked(revoked=revoked)


@router.delete(
    "/sessions/{session_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(401, 404, 429),
    dependencies=[rate_limit("auth_revoke_session", limit=30, window_seconds=900, per="user")],
    summary="Sign out one session",
    description=(
        "Revokes one of the account's sessions (it may be the current one). 404 with code "
        "session_not_found for an unknown id, a session already ended or one of another "
        "account."
    ),
)
def revoke_one_session(session_id: uuid.UUID, user: CurrentUser, db: DbSession) -> Response:
    sessions_service.revoke_owned_session(db, user, session_id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/password-reset",
    status_code=status.HTTP_202_ACCEPTED,
    responses=error_responses(429),
    dependencies=[rate_limit("auth_password_reset", limit=10, window_seconds=3600)],
    summary="Ask for a password reset link",
    description=(
        "Always answers 202, whether or not an account uses this address; when one does, a "
        "reset link (valid 1 hour, single use) is sent to it."
    ),
)
def request_password_reset(
    body: PasswordResetRequest,
    db: DbSession,
    settings: SettingsDep,
    sender: EmailSenderDep,
    limiter: LimiterDep,
) -> Response:
    service.request_password_reset(
        db, body.email, sender=sender, limiter=limiter, settings=settings
    )
    return Response(status_code=status.HTTP_202_ACCEPTED)


@router.post(
    "/password-reset/confirm",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(400, 429),
    dependencies=[rate_limit("auth_password_reset_confirm", limit=20, window_seconds=900)],
    summary="Set a new password with a reset link",
    description=(
        "Consumes the reset token, sets the new password and signs out every session. 400 "
        "(code invalid_token) when the token is unknown, used or expired."
    ),
)
def confirm_password_reset(
    body: PasswordResetConfirm, db: DbSession, hasher: PasswordHasherDep
) -> Response:
    service.confirm_password_reset(db, body.token, body.new_password, hasher=hasher)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
