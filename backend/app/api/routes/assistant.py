"""AI Creative Director API (/api/v1/assistant): status, conversations, actions.

Not configured by default: without a text (LLM) provider, GET /status says so and
creating a conversation or sending a message answers 503 assistant_unavailable,
storing nothing. Actions proposed by the model run only when the user confirms them.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Body, Response, status

from app.api.deps import CurrentUser, DbSession, SettingsDep, rate_limit
from app.core.errors import ApiError
from app.models.generation_assistant import AssistantConversation as ConversationRecord
from app.models.generation_assistant import AssistantMessage as MessageRecord
from app.schemas.assistant import (
    AssistantAction,
    AssistantAgent,
    AssistantMessage,
    AssistantStatus,
    AssistantTool,
    Conversation,
    ConversationCreate,
    ConversationDetail,
    ConversationList,
    MessageCreate,
    MessageExchange,
)
from app.schemas.errors import error_responses
from app.services import assistant as assistant_service
from app.services import generation_providers as providers
from app.services.assistant_agents import AGENTS, TOOLS

router = APIRouter(prefix="/api/v1/assistant", tags=["assistant"])


def _limit(name: str, limit: int):
    return Annotated[
        None, rate_limit(f"assistant_{name}", limit=limit, window_seconds=60, per="user")
    ]


StatusLimit = _limit("status", 600)
ListLimit = _limit("list", 600)
GetLimit = _limit("get", 600)
CreateLimit = _limit("create", 120)
DeleteLimit = _limit("delete", 120)
MessageLimit = _limit("message", 20)
ConfirmLimit = _limit("confirm", 120)
RejectLimit = _limit("reject", 120)


def _raise(error: assistant_service.AssistantError) -> None:
    raise ApiError(error.status_code, error.code, error.message, **error.extra) from error


def _message(record: MessageRecord) -> AssistantMessage:
    return AssistantMessage(
        id=record.id,
        role=record.role,  # type: ignore[arg-type]
        content=record.content,
        provider=record.provider,
        actions=[AssistantAction(**action) for action in record.actions or []],
        created_at=record.created_at,
    )


def _conversation(record: ConversationRecord) -> Conversation:
    return Conversation(
        id=record.id,
        title=record.title,
        agent=record.agent,  # type: ignore[arg-type]
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


@router.get(
    "/status",
    response_model=AssistantStatus,
    responses=error_responses(401, 429),
    summary="Whether the assistant is configured, and its agents",
)
def get_status(user: CurrentUser, _limit: StatusLimit) -> AssistantStatus:
    names = [p.name for p in providers.candidates(providers.Capability.TEXT)]
    return AssistantStatus(
        configured=bool(names),
        providers=names,
        message="Ready." if names else assistant_service.UNAVAILABLE_MESSAGE,
        agents=[
            AssistantAgent(
                id=agent.id,  # type: ignore[arg-type]
                name=agent.name,
                description=agent.description,
                tools=[
                    AssistantTool(name=t, description=TOOLS[t].description) for t in agent.tools
                ],
            )
            for agent in AGENTS.values()
        ],
        setup=["ASSISTANT_OLLAMA_URL", "ASSISTANT_OLLAMA_MODEL"],
    )


@router.get(
    "/conversations",
    response_model=ConversationList,
    responses=error_responses(401, 429),
    summary="My conversations, most recent first (kept when the assistant is off)",
)
def list_conversations(db: DbSession, user: CurrentUser, _limit: ListLimit) -> ConversationList:
    return ConversationList(
        items=[_conversation(c) for c in assistant_service.list_conversations(db, user.id)]
    )


@router.post(
    "/conversations",
    status_code=status.HTTP_201_CREATED,
    response_model=Conversation,
    responses=error_responses(401, 422, 429, 503),
    summary="Start a conversation with an agent",
    description="503 assistant_unavailable when no text provider is configured (the default).",
)
def create_conversation(
    body: Annotated[ConversationCreate, Body()],
    db: DbSession,
    user: CurrentUser,
    _limit: CreateLimit,
) -> Conversation:
    try:
        record = assistant_service.create_conversation(
            db, user.id, agent=body.agent, title=body.title
        )
    except assistant_service.AssistantError as error:
        _raise(error)
    return _conversation(record)


@router.get(
    "/conversations/{conversation_id}",
    response_model=ConversationDetail,
    responses=error_responses(401, 404, 429),
    summary="A conversation and its messages",
)
def get_conversation(
    conversation_id: uuid.UUID, db: DbSession, user: CurrentUser, _limit: GetLimit
) -> ConversationDetail:
    try:
        record = assistant_service.get_owned(db, conversation_id, user.id)
    except assistant_service.AssistantError as error:
        _raise(error)
    return ConversationDetail(
        **_conversation(record).model_dump(),
        messages=[_message(m) for m in assistant_service.messages_of(db, record)],
    )


@router.delete(
    "/conversations/{conversation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(401, 404, 429),
    summary="Delete a conversation and its messages",
)
def delete_conversation(
    conversation_id: uuid.UUID, db: DbSession, user: CurrentUser, _limit: DeleteLimit
) -> Response:
    try:
        assistant_service.delete_conversation(
            db, assistant_service.get_owned(db, conversation_id, user.id)
        )
    except assistant_service.AssistantError as error:
        _raise(error)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/conversations/{conversation_id}/messages",
    status_code=status.HTTP_201_CREATED,
    response_model=MessageExchange,
    responses=error_responses(401, 404, 422, 429, 502, 503),
    summary="Send a message and get the agent's reply",
    description=(
        "The reply comes from the server's text providers (ordered fallback). Proposed "
        "actions are listed on the reply and run only when confirmed. 503 "
        "assistant_unavailable without a text provider; 502 assistant_provider_failed when "
        "every provider failed (nothing stored); 429 assistant_quota_exceeded."
    ),
)
def send_message(
    conversation_id: uuid.UUID,
    body: Annotated[MessageCreate, Body()],
    db: DbSession,
    user: CurrentUser,
    _limit: MessageLimit,
) -> MessageExchange:
    try:
        record = assistant_service.get_owned(db, conversation_id, user.id)
        sent, reply = assistant_service.send_message(db, record, content=body.content)
    except assistant_service.AssistantError as error:
        _raise(error)
    return MessageExchange(user_message=_message(sent), reply=_message(reply))


def _decide(conversation_id, action_id, db, settings, user, confirm: bool) -> AssistantMessage:
    try:
        record = assistant_service.get_owned(db, conversation_id, user.id)
        message = assistant_service.decide_action(
            db, settings, user, record, action_id, confirm=confirm
        )
    except assistant_service.AssistantError as error:
        _raise(error)
    return _message(message)


@router.post(
    "/conversations/{conversation_id}/actions/{action_id}/confirm",
    response_model=AssistantMessage,
    responses=error_responses(401, 404, 409, 429),
    summary="Confirm a proposed action: it runs now",
    description=(
        "Runs the action with the regular services and returns the message with the action "
        "done (result) or failed (error, for example generation_engine_unavailable). 409 "
        "action_already_decided."
    ),
)
def confirm_action(
    conversation_id: uuid.UUID,
    action_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: ConfirmLimit,
) -> AssistantMessage:
    return _decide(conversation_id, action_id, db, settings, user, True)


@router.post(
    "/conversations/{conversation_id}/actions/{action_id}/reject",
    response_model=AssistantMessage,
    responses=error_responses(401, 404, 409, 429),
    summary="Reject a proposed action",
)
def reject_action(
    conversation_id: uuid.UUID,
    action_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: RejectLimit,
) -> AssistantMessage:
    return _decide(conversation_id, action_id, db, settings, user, False)
