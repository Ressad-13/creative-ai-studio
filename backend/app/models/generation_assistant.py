"""AI Creative Director conversations (assistant track, stored with the generation models).

A conversation belongs to one user and one specialised agent. Each message keeps the
provider that wrote it (assistant messages) and the actions the model *proposed*:
nothing runs until the user confirms an action (app/services/assistant.py).
"""

import uuid
from typing import Any

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, Timestamps, UUIDPrimaryKey
from app.models.generation import JSONValue

ASSISTANT_ROLES = ("user", "assistant")
CONVERSATION_TITLE_MAX_LENGTH = 120
MESSAGE_MAX_LENGTH = 4000


class AssistantConversation(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "assistant_conversations"
    __table_args__ = (
        Index("ix_assistant_conversations_owner_id_updated_at", "owner_id", "updated_at"),
    )

    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(CONVERSATION_TITLE_MAX_LENGTH))
    agent: Mapped[str] = mapped_column(String(30))


class AssistantMessage(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "assistant_messages"
    __table_args__ = (
        CheckConstraint(
            "role IN (" + ", ".join(f"'{role}'" for role in ASSISTANT_ROLES) + ")", name="role"
        ),
        Index("ix_assistant_messages_conversation_id_created_at", "conversation_id", "created_at"),
    )

    conversation_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assistant_conversations.id", ondelete="CASCADE")
    )
    # Denormalised for per-user quotas without a join.
    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    role: Mapped[str] = mapped_column(String(10))
    content: Mapped[str] = mapped_column(Text)
    provider: Mapped[str | None] = mapped_column(String(50), default=None)
    # Proposed actions: [{id, tool, arguments, summary, status, result, error}].
    actions: Mapped[list[dict[str, Any]]] = mapped_column(JSONValue, default=list)
