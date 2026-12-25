"""Accounts: sign-up, profile, password change, deletion, email verification,
email change and data export."""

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
    EmailChangeRequest,
    EmailChangeResponse,
    EmailVerification,
    PasswordChange,
)
from app.schemas.accounts_export import AccountExport
from app.schemas.errors import error_responses
from app.services import accounts as service
from app.services import accounts_export as export_service
from app.services import media as media_service
from app.services.accounts_context import EmailSenderDep, PasswordHasherDep
from app.services.storage import get_storage

router = APIRouter(prefix="/api/v1/accounts", tags=["accounts"])

LimiterDep = Annotated[RateLimiter, Depends(get_rate_limiter)]
VERIFICATION_EMAILS_PER_USER = 5
VERIFICATION_EMAILS_WINDOW_SECONDS = 60 * 60
EMAIL_CHANGES_PER_USER = 5
EMAIL_CHANGES_WINDOW_SECONDS = 60 * 60


def _hit_user_limit(limiter: RateLimiter, key: str, limit: int, window: int) -> None:
    result = limiter.hit(key, limit, window)
    if not result.allowed:
        raise ApiError(
            429,
            "too_many_requests",
            "Trop de demandes. Réessaie plus tard.",
            headers={"Retry-After": str(result.retry_after_seconds)},
        )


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
    _hit_user_limit(
        limiter,
        f"accounts_verification_email_user:{user.id}",
        VERIFICATION_EMAILS_PER_USER,
        VERIFICATION_EMAILS_WINDOW_SECONDS,
    )
    if user.email_verified_at is None:
        service.send_verification_email(db, user, sender, settings)
        db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/email-verification",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(400, 409, 429),
    dependencies=[rate_limit("accounts_email_verification", limit=20, window_seconds=900)],
    summary="Confirm the email address (verification or email change)",
    description=(
        "Consumes the token of a verification email or of an email-change email (both valid "
        "24 hours, single use). An email-change token switches the account to the new "
        "address, marks it verified, cancels pending verification and password-reset links "
        "and notifies the previous address. 400 with code invalid_token when the token is "
        "unknown, used or expired; 409 with code email_taken when another account took the "
        "new address in the meantime. No authentication needed."
    ),
)
def confirm_email(body: EmailVerification, db: DbSession, sender: EmailSenderDep) -> Response:
    notice = service.verify_email(db, body.token)
    db.commit()
    if notice is not None:
        sender.send(notice)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/me/email-change",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=EmailChangeResponse,
    responses=error_responses(401, 422, 429),
    dependencies=[rate_limit("accounts_email_change", limit=20, window_seconds=900)],
    summary="Ask to change the email address",
    description=(
        "Checks the current password (401, code invalid_credentials; 429 with code "
        "too_many_attempts after repeated failures), then sends a confirmation link (valid 24 "
        "hours, single use) to the new address; the address changes only once the link is "
        "confirmed with POST /api/v1/accounts/email-verification. A new request replaces the "
        "previous link. The answer is the same whether or not another account uses the new "
        "address (that address then gets a notice without link). 422 with code "
        "email_unchanged for the current address. At most 5 requests per hour per account "
        "(429, code too_many_requests)."
    ),
)
def request_email_change(
    body: EmailChangeRequest,
    user: CurrentUser,
    db: DbSession,
    settings: SettingsDep,
    hasher: PasswordHasherDep,
    sender: EmailSenderDep,
    limiter: LimiterDep,
) -> EmailChangeResponse:
    service.check_password_of_signed_in_user(db, user, body.current_password, hasher, limiter)
    if body.new_email == user.email:
        raise ApiError(
            422, "email_unchanged", "La nouvelle adresse e-mail est identique à l'adresse actuelle."
        )
    _hit_user_limit(
        limiter,
        f"accounts_email_change_user:{user.id}",
        EMAIL_CHANGES_PER_USER,
        EMAIL_CHANGES_WINDOW_SECONDS,
    )
    message, expires_at = service.request_email_change(db, user, body.new_email, settings=settings)
    db.commit()
    if message is not None:
        sender.send(message)
    return EmailChangeResponse(new_email=body.new_email, expires_at=expires_at)


@router.get(
    "/me/export",
    response_model=AccountExport,
    responses=error_responses(401, 429),
    dependencies=[rate_limit("accounts_export", limit=5, window_seconds=3600, per="user")],
    summary="Export my data (data protection)",
    description=(
        "Returns the account's own data as one JSON document: the account, its sessions "
        "(never their tokens), projects with their versions, media metadata and generation "
        "requests. No file contents and no storage locations: media files are downloaded "
        "from the media endpoints. Served as an attachment. At most 5 exports per hour per "
        "account (429, code too_many_requests)."
    ),
)
def export_me(
    user: CurrentUser, session: CurrentSession, db: DbSession, response: Response
) -> AccountExport:
    export = export_service.build_export(db, user, session)
    stamp = export.exported_at.strftime("%Y%m%d-%H%M%S")
    response.headers["Content-Disposition"] = (
        f'attachment; filename="creative-ai-studio-export-{stamp}.json"'
    )
    response.headers["Cache-Control"] = "no-store"
    return export
