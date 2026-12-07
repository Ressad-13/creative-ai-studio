"""Request and response bodies of /api/v1/auth."""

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
