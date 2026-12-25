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
        subject="Confirme ton adresse e-mail",
        body=(
            "Confirme ton adresse e-mail Creative AI Studio en ouvrant ce lien "
            f"(valable 24 heures) :\n{link}\n\nSi tu n'as pas créé de compte, ignore cet e-mail."
        ),
        token=token,
    )


def password_reset_email(to: str, token: str, base_url: str) -> EmailMessage:
    link = _link(base_url, "/account/reset-password", token)
    return EmailMessage(
        to=to,
        kind=KIND_PASSWORD_RESET,
        subject="Change ton mot de passe",
        body=(
            "Change ton mot de passe Creative AI Studio en ouvrant ce lien "
            f"(valable 1 heure, une seule fois) :\n{link}\n\n"
            "Si tu n'as rien demandé, ignore cet e-mail : ton mot de passe ne change pas."
        ),
        token=token,
    )


def email_change_email(to: str, token: str, base_url: str) -> EmailMessage:
    link = _link(base_url, "/account/verify-email", token)
    return EmailMessage(
        to=to,
        kind=KIND_EMAIL_CHANGE,
        subject="Confirme ta nouvelle adresse e-mail",
        body=(
            "Confirme que cette adresse devient l'e-mail de ton compte Creative AI Studio "
            f"en ouvrant ce lien (valable 24 heures, une seule fois) :\n{link}\n\n"
            "Si tu n'as pas demandé ce changement, ignore cet e-mail : rien ne change."
        ),
        token=token,
    )


def email_change_unavailable_email(to: str) -> EmailMessage:
    """Sent to the requested address when an account already uses it (no link)."""
    return EmailMessage(
        to=to,
        kind=KIND_EMAIL_CHANGE_UNAVAILABLE,
        subject="Demande de changement d'adresse e-mail",
        body=(
            "Quelqu'un a demandé à utiliser cette adresse pour un compte Creative AI Studio, mais "
            "un compte l'utilise déjà : rien n'a été changé. Si c'était toi, connecte-toi plutôt "
            "avec cette adresse. Sinon, ignore cet e-mail."
        ),
        token="",
    )


def email_changed_notice(to: str, new_email: str) -> EmailMessage:
    """Sent to the previous address once the change is confirmed (no link)."""
    return EmailMessage(
        to=to,
        kind=KIND_EMAIL_CHANGED_NOTICE,
        subject="Ton adresse e-mail a été changée",
        body=(
            "L'adresse e-mail de ton compte Creative AI Studio a été changée pour "
            f"{new_email}. Si tu n'as pas fait ce changement, change ton mot de passe depuis "
            "la nouvelle adresse ou contacte l'assistance."
        ),
        token="",
    )
