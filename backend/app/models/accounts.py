"""Account credentials and one-time tokens (backend-accounts track).

* ``password_credentials``: one scrypt password hash per user
  (app/services/accounts_passwords.py).
* ``account_tokens``: single-use tokens for email verification, password
  reset and email change (``new_email`` holds the requested address). Only
  the SHA-256 hash of a token is stored, like session tokens
  (app/core/auth.py), so a database leak does not reveal usable links.

Both tables reference ``users.id`` with ON DELETE CASCADE: deleting an
account deletes its credentials and tokens.
"""

import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, UUIDPrimaryKey, utcnow

PURPOSE_EMAIL_VERIFICATION = "email_verification"
PURPOSE_PASSWORD_RESET = "password_reset"  # noqa: S105 (a label, not a secret)
PURPOSE_EMAIL_CHANGE = "email_change"


class PasswordCredential(Base):
    __tablename__ = "password_credentials"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    # Self-describing: "scrypt$<n>$<r>$<p>$<salt b64>$<hash b64>".
    password_hash: Mapped[str] = mapped_column(String(255))
    updated_at: Mapped[datetime] = mapped_column(default=utcnow, onupdate=utcnow)


class AccountToken(UUIDPrimaryKey, Base):
    """A single-use token sent by email, valid until expires_at while used_at is null."""

    __tablename__ = "account_tokens"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    purpose: Mapped[str] = mapped_column(String(32))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(default=utcnow)
    expires_at: Mapped[datetime]
    used_at: Mapped[datetime | None] = mapped_column(default=None)
    # Email change only: the address to switch to once the link is opened.
    new_email: Mapped[str | None] = mapped_column(String(320), default=None)
