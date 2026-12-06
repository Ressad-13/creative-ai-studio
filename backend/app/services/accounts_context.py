"""Per-application objects of the accounts module, as FastAPI dependencies.

They live on ``app.state`` (created on first use, since app/main.py is owned
by the coordinator) so tests can replace them explicitly:

* ``app.state.password_hasher``: the production ``PasswordHasher`` by default.
  A hasher built with ``PasswordHasher.insecure_for_tests()`` is refused when
  APP_ENV is production.
* ``app.state.accounts_email_sender``: ``LoggingEmailSender`` by default
  (message body logged only in development); tests set a ``MemoryOutbox``.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends, Request

from app.core.config import Settings
from app.services.accounts_email import EmailSender, LoggingEmailSender
from app.services.accounts_passwords import PasswordHasher


def password_hasher_for(state: object, settings: Settings) -> PasswordHasher:
    hasher = getattr(state, "password_hasher", None)
    if hasher is None:
        hasher = PasswordHasher()
        setattr(state, "password_hasher", hasher)  # noqa: B010
    if hasher.insecure and settings.app_env == "production":
        raise RuntimeError("An insecure password hasher cannot be used in production.")
    return hasher


def email_sender_for(state: object, settings: Settings) -> EmailSender:
    sender = getattr(state, "accounts_email_sender", None)
    if sender is None:
        sender = LoggingEmailSender(include_body=settings.app_env == "development")
        setattr(state, "accounts_email_sender", sender)  # noqa: B010
    return sender


def get_password_hasher(request: Request) -> PasswordHasher:
    return password_hasher_for(request.app.state, request.app.state.settings)


def get_email_sender(request: Request) -> EmailSender:
    return email_sender_for(request.app.state, request.app.state.settings)


def web_app_url(settings: Settings) -> str:
    """Base URL of the web application, used in the links sent by email.

    The first CORS origin is the web application (there is no dedicated
    setting yet; requested from the coordinator).
    """
    return settings.cors_origins[0] if settings.cors_origins else "http://localhost:3000"


PasswordHasherDep = Annotated[PasswordHasher, Depends(get_password_hasher)]
EmailSenderDep = Annotated[EmailSender, Depends(get_email_sender)]
