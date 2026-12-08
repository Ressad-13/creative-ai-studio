"""Account emails (verification, password reset) behind a small interface.

No real email is sent: choosing a paid provider is an owner decision. A
provider is added later by implementing ``EmailSender.send`` and setting it on
``app.state.accounts_email_sender`` (app/services/accounts_context.py).

Messages without a link (notices) carry an empty ``token``.

* ``LoggingEmailSender`` (default): logs the recipient, kind and subject.
  The body, which holds the single-use token, is logged only in development
  (so a developer can follow the link); never in test or production logs.
* ``MemoryOutbox``: keeps the messages in memory; tests read the token from it
  to complete the verification and reset flows for real.
"""

from __future__ import annotations

import logging
import threading
from dataclasses import dataclass
from typing import Protocol
from urllib.parse import quote

logger = logging.getLogger("app.accounts.email")

KIND_EMAIL_VERIFICATION = "email_verification"
KIND_PASSWORD_RESET = "password_reset"  # noqa: S105 (a label, not a secret)
KIND_EMAIL_CHANGE = "email_change"
KIND_EMAIL_CHANGE_UNAVAILABLE = "email_change_unavailable"
KIND_EMAIL_CHANGED_NOTICE = "email_changed_notice"


@dataclass(frozen=True)
class EmailMessage:
    to: str
    kind: str
    subject: str
    body: str
    # The single-use token carried by the message (also inside ``body``).
    token: str


class EmailSender(Protocol):
    def send(self, message: EmailMessage) -> None: ...


class LoggingEmailSender:
    def __init__(self, *, include_body: bool = False) -> None:
        self.include_body = include_body

    def send(self, message: EmailMessage) -> None:
        if self.include_body:
            logger.info(
                "Email (not sent, development) to %s [%s] %s\n%s",
                message.to,
                message.kind,
                message.subject,
                message.body,
            )
        else:
            logger.info("Email (not sent) to %s [%s] %s", message.to, message.kind, message.subject)


class MemoryOutbox:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.messages: list[EmailMessage] = []

    def send(self, message: EmailMessage) -> None:
        with self._lock:
            self.messages.append(message)

    def last(self, to: str | None = None, kind: str | None = None) -> EmailMessage | None:
        with self._lock:
            for message in reversed(self.messages):
                if (to is None or message.to == to) and (kind is None or message.kind == kind):
                    return message
        return None


def _link(base_url: str, path: str, token: str) -> str:
    return f"{base_url.rstrip('/')}{path}?token={quote(token)}"


def verification_email(to: str, token: str, base_url: str) -> EmailMessage:
    link = _link(base_url, "/account/verify-email", token)
    return EmailMessage(
        to=to,
        kind=KIND_EMAIL_VERIFICATION,
        subject="Confirm your email address",
        body=(
            "Confirm your Creative AI Studio email address by opening this link "
            f"(valid 24 hours):\n{link}\n\nIf you did not create an account, ignore this email."
        ),
        token=token,
    )


def password_reset_email(to: str, token: str, base_url: str) -> EmailMessage:
    link = _link(base_url, "/account/reset-password", token)
    return EmailMessage(
        to=to,
        kind=KIND_PASSWORD_RESET,
        subject="Reset your password",
        body=(
            "Reset your Creative AI Studio password by opening this link "
            f"(valid 1 hour, single use):\n{link}\n\n"
            "If you did not ask for a reset, ignore this email: your password is unchanged."
        ),
        token=token,
    )


def email_change_email(to: str, token: str, base_url: str) -> EmailMessage:
    link = _link(base_url, "/account/verify-email", token)
    return EmailMessage(
        to=to,
        kind=KIND_EMAIL_CHANGE,
        subject="Confirm your new email address",
        body=(
            "Confirm that this address becomes the email of your Creative AI Studio account "
            f"by opening this link (valid 24 hours, single use):\n{link}\n\n"
            "If you did not ask for this change, ignore this email: nothing changes."
        ),
        token=token,
    )


def email_change_unavailable_email(to: str) -> EmailMessage:
    """Sent to the requested address when an account already uses it (no link)."""
    return EmailMessage(
        to=to,
        kind=KIND_EMAIL_CHANGE_UNAVAILABLE,
        subject="Email change request",
        body=(
            "Someone asked to use this address for a Creative AI Studio account, but an "
            "account already uses it, so nothing was changed. If this was you, sign in "
            "with this address instead. Otherwise, ignore this email."
        ),
        token="",
    )


def email_changed_notice(to: str, new_email: str) -> EmailMessage:
    """Sent to the previous address once the change is confirmed (no link)."""
    return EmailMessage(
        to=to,
        kind=KIND_EMAIL_CHANGED_NOTICE,
        subject="Your email address was changed",
        body=(
            "The email address of your Creative AI Studio account was changed to "
            f"{new_email}. If you did not make this change, reset your password from the "
            "new address or contact support."
        ),
        token="",
    )
