"""Request and response bodies of /api/v1/auth."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import Field

from app.schemas.accounts import AccountResponse, AnyPassword, Email, Password
from app.schemas.base import RequestModel, ResponseModel


class SignIn(RequestModel):
    email: str = Field(min_length=1, max_length=320)
    password: AnyPassword


class RefreshRequest(RequestModel):
    refresh_token: str = Field(min_length=1, max_length=256)


class TokenResponse(ResponseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"  # noqa: S105
    access_expires_at: datetime
    refresh_token: str
    refresh_expires_at: datetime
    account: AccountResponse


class PasswordResetRequest(RequestModel):
    email: Email


class PasswordResetConfirm(RequestModel):
    token: str = Field(min_length=1, max_length=256)
    new_password: Password


class SessionResponse(ResponseModel):
    """A signed-in device. Tokens are never returned, only metadata."""

    id: uuid.UUID
    device_label: str = Field(
        description="Readable label derived from the User-Agent, e.g. 'Safari on iPhone'."
    )
    user_agent: str | None = Field(description="User-Agent sent at sign-in (255 characters max).")
    created_at: datetime = Field(description="Sign-in time.")
    last_used_at: datetime = Field(
        description="Last sign-in or token refresh of this session (refreshed about every "
        "access-token lifetime while the device is in use)."
    )
    current: bool = Field(description="True for the session making this request.")


class SessionList(ResponseModel):
    items: list[SessionResponse]


class SessionsRevoked(ResponseModel):
    revoked: int = Field(ge=0, description="Number of sessions signed out.")
