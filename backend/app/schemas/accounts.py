"""Request and response bodies of /api/v1/accounts."""

import re
import uuid
from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, Field

from app.core.auth import normalize_email
from app.schemas.base import RequestModel, ResponseModel

PASSWORD_MIN_LENGTH = 10
PASSWORD_MAX_LENGTH = 128
DISPLAY_NAME_MAX_LENGTH = 100

_LOCAL_PART = re.compile(r"^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$")
_DOMAIN_LABEL = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")


def validate_email(value: str) -> str:
    """Normalize (trim, lower-case) and check the syntax of an email address.

    A pragmatic check (no quoted local parts, no IP literals); the real proof
    of ownership is the verification email.
    """
    email = normalize_email(value)
    if len(email) > 320 or email.count("@") != 1:
        raise ValueError("Saisis une adresse e-mail valide.")
    local, domain = email.split("@")
    labels = domain.split(".")
    if (
        not 1 <= len(local) <= 64
        or not _LOCAL_PART.match(local)
        or local.startswith(".")
        or local.endswith(".")
        or ".." in local
        or len(domain) > 253
        or len(labels) < 2
        or not all(_DOMAIN_LABEL.match(label) for label in labels)
        or labels[-1].isdigit()
    ):
        raise ValueError("Saisis une adresse e-mail valide.")
    return email


def _strip(value: str) -> str:
    return value.strip()


Email = Annotated[str, Field(max_length=320), AfterValidator(validate_email)]
Password = Annotated[
    str,
    Field(
        min_length=PASSWORD_MIN_LENGTH,
        max_length=PASSWORD_MAX_LENGTH,
        description=f"{PASSWORD_MIN_LENGTH} to {PASSWORD_MAX_LENGTH} characters.",
    ),
]
# Existing passwords are checked, not validated against the current policy.
AnyPassword = Annotated[str, Field(min_length=1, max_length=1024)]
DisplayName = Annotated[str, Field(max_length=DISPLAY_NAME_MAX_LENGTH), AfterValidator(_strip)]


class AccountResponse(ResponseModel):
    id: uuid.UUID
    email: str
    display_name: str
    email_verified: bool
    created_at: datetime
    version: int


class AccountCreate(RequestModel):
    email: Email
    password: Password
    display_name: DisplayName = ""


class AccountUpdate(RequestModel):
    display_name: DisplayName | None = None


class PasswordChange(RequestModel):
    current_password: AnyPassword
    new_password: Password


class AccountDeletion(RequestModel):
    password: AnyPassword


class EmailVerification(RequestModel):
    token: str = Field(min_length=1, max_length=256)


class EmailChangeRequest(RequestModel):
    new_email: Email
    current_password: AnyPassword


class EmailChangeResponse(ResponseModel):
    new_email: str = Field(description="The requested address, normalized.")
    expires_at: datetime = Field(description="The confirmation link stops working after this.")
