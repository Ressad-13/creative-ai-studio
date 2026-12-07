"""Accounts: sign-up, profile, password change, deletion, email verification."""

from typing import Annotated

from fastapi import APIRouter, Depends, Header, Response, status

from app.api.deps import (
    CurrentSession,
    CurrentUser,
    DbSession,
    SettingsDep,
    get_rate_limiter,
    rate_limit,
)
from app.core.errors import ApiError
from app.core.rate_limit import RateLimiter
from app.schemas.accounts import (
    AccountCreate,
    AccountDeletion,
    AccountResponse,
    AccountUpdate,
    EmailVerification,
    PasswordChange,
)
from app.schemas.errors import error_responses
from app.services import accounts as service
from app.services import media as media_service
from app.services.accounts_context import EmailSenderDep, PasswordHasherDep
from app.services.storage import get_storage

router = APIRouter(prefix="/api/v1/accounts", tags=["accounts"])

LimiterDep = Annotated[RateLimiter, Depends(get_rate_limiter)]
VERIFICATION_EMAILS_PER_USER = 5
VERIFICATION_EMAILS_WINDOW_SECONDS = 60 * 60


def _etag(response: Response, version: int) -> None:
    response.headers["ETag"] = f'"{version}"'


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=AccountResponse,
    responses=error_responses(409, 429),
    dependencies=[rate_limit("accounts_sign_up", limit=10, window_seconds=3600)],
    summary="Create an account (sign-up)",
    description=(
        "Creates an account with an email address and a password (10 to 128 characters) and "
        "sends a verification email. 409 with code email_taken when the address is used."
    ),
)
def create_account(
    body: AccountCreate,
    db: DbSession,
    settings: SettingsDep,
    hasher: PasswordHasherDep,
    sender: EmailSenderDep,
) -> AccountResponse:
    user = service.create_account(
        db,
        email=body.email,
        password=body.password,
        display_name=body.display_name,
        hasher=hasher,
        sender=sender,
        settings=settings,
    )
    return service.account_response(user)


@router.get(
    "/me",
    response_model=AccountResponse,
    responses=error_responses(401),
    summary="The signed-in account",
    description="Returns the account; the ETag header carries its version.",
)
def get_me(user: CurrentUser, response: Response) -> AccountResponse:
    _etag(response, user.version)
    return service.account_response(user)


@router.patch(
    "/me",
    response_model=AccountResponse,
    responses=error_responses(401, 409),
    summary="Update the profile",
    description=(
        "Changes the display name and increments the version. With If-Match: <version>, "
        "answers 409 (code version_conflict) when the account changed in between."
    ),
)
def update_me(
    body: AccountUpdate,
    user: CurrentUser,
    db: DbSession,
    response: Response,
    if_match: Annotated[str | None, Header(description="Expected version.")] = None,
) -> AccountResponse:
    service.update_profile(
        user, display_name=body.display_name, if_match=service.parse_if_match(if_match)
    )
    db.commit()
    _etag(response, user.version)
    return service.account_response(user)


@router.post(
    "/me/password",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(401, 429),
    dependencies=[rate_limit("accounts_password_change", limit=20, window_seconds=900)],
    summary="Change the password",
    description=(
        "Checks the current password (401, code invalid_credentials), sets the new one and "
        "signs out every other session; the current session stays signed in."
    ),
)
def change_password(
    body: PasswordChange,
    user: CurrentUser,
    session: CurrentSession,
    db: DbSession,
    hasher: PasswordHasherDep,
    limiter: LimiterDep,
) -> Response:
    service.check_password_of_signed_in_user(db, user, body.current_password, hasher, limiter)
    service.change_password(db, user, session, new_password=body.new_password, hasher=hasher)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/me/deletion",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(401, 429),
    dependencies=[rate_limit("accounts_deletion", limit=20, window_seconds=900)],
    summary="Delete the account and all its data",
    description=(
        "After checking the password (401, code invalid_credentials), deletes the account, "
        "its sessions and every resource it owns. This cannot be undone."
    ),
)
def delete_me(
    body: AccountDeletion,
    user: CurrentUser,
    db: DbSession,
    hasher: PasswordHasherDep,
    limiter: LimiterDep,
    settings: SettingsDep,
) -> Response:
    service.check_password_of_signed_in_user(db, user, body.password, hasher, limiter)
    owner_id = user.id
    service.delete_account(db, user)
    db.commit()
    # Files are removed only once the rows are gone, so a failed commit keeps both.
    media_service.delete_owner_files(get_storage(settings), owner_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/me/verification-email",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(401, 429),
    dependencies=[rate_limit("accounts_verification_email", limit=10, window_seconds=3600)],
    summary="Send the verification email again",
    description=(
        "Sends a new verification link (the previous one stops working). Does nothing when "
        "the address is already verified."
    ),
)
def resend_verification_email(
    user: CurrentUser,
    db: DbSession,
    settings: SettingsDep,
    sender: EmailSenderDep,
    limiter: LimiterDep,
) -> Response:
    result = limiter.hit(
        f"accounts_verification_email_user:{user.id}",
        VERIFICATION_EMAILS_PER_USER,
        VERIFICATION_EMAILS_WINDOW_SECONDS,
    )
    if not result.allowed:
        raise ApiError(
            429,
            "too_many_requests",
            "Too many requests. Try again later.",
            headers={"Retry-After": str(result.retry_after_seconds)},
        )
    if user.email_verified_at is None:
        service.send_verification_email(db, user, sender, settings)
        db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/email-verification",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(400, 429),
    dependencies=[rate_limit("accounts_email_verification", limit=20, window_seconds=900)],
    summary="Confirm the email address",
    description=(
        "Consumes the token of a verification email (valid 24 hours, single use). 400 with "
        "code invalid_token when it is unknown, used or expired. No authentication needed."
    ),
)
def confirm_email(body: EmailVerification, db: DbSession) -> Response:
    service.verify_email(db, body.token)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
