"""AI Creative Director (assistant) request and response models."""

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import ConfigDict, Field, StringConstraints

from app.models.generation_assistant import CONVERSATION_TITLE_MAX_LENGTH, MESSAGE_MAX_LENGTH
from app.schemas.base import RequestModel, ResponseModel

AgentId = Literal["director", "photo", "video", "audio", "generation"]
ActionStatus = Literal["proposed", "done", "rejected", "failed", "invalid"]


class AssistantTool(ResponseModel):
    name: str
    description: str


class AssistantAgent(ResponseModel):
    id: AgentId
    name: str
    description: str
    tools: list[AssistantTool]


class AssistantStatus(ResponseModel):
    configured: bool = Field(
        description="False by default: no text (LLM) provider is enabled on this server."
    )
    providers: list[str] = Field(description="Text providers in trial order, if configured.")
    message: str
    agents: list[AssistantAgent]
    setup: list[str] = Field(description="Server environment variables that enable a local LLM.")


class ConversationCreate(RequestModel):
    model_config = ConfigDict(extra="forbid")

    agent: AgentId = "director"
    title: (
        Annotated[
            str,
            StringConstraints(
                strip_whitespace=True, min_length=1, max_length=CONVERSATION_TITLE_MAX_LENGTH
            ),
        ]
        | None
    ) = None


class MessageCreate(RequestModel):
    model_config = ConfigDict(extra="forbid")

    content: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MESSAGE_MAX_LENGTH)
    ]


class AssistantAction(ResponseModel):
    id: uuid.UUID
    tool: str
    arguments: dict[str, Any]
    summary: str
    status: ActionStatus = Field(
        description=(
            "proposed: waiting for the user's decision; done (result set), failed (error "
            "set), rejected, or invalid (the model proposed values that were refused)."
        )
    )
    result: dict[str, Any] | None
    error: str | None


class AssistantMessage(ResponseModel):
    id: uuid.UUID
    role: Literal["user", "assistant"]
    content: str
    provider: str | None = Field(description="Provider that wrote an assistant message.")
    actions: list[AssistantAction]
    created_at: datetime


class Conversation(ResponseModel):
    id: uuid.UUID
    title: str
    agent: AgentId
    created_at: datetime
    updated_at: datetime


class ConversationList(ResponseModel):
    items: list[Conversation]


class ConversationDetail(Conversation):
    messages: list[AssistantMessage]


class MessageExchange(ResponseModel):
    user_message: AssistantMessage
    reply: AssistantMessage
