"""AI Creative Director: conversations through the LLM provider registry.

* Without a text provider (the default), ``require_llm`` refuses with 503
  ``assistant_unavailable`` and nothing is stored: the assistant is "not configured".
* A message is answered by ``generation_providers.chat`` (Ollama locally when
  configured, with the registry's ordered fallback). The user's message and the reply
  are stored together, only when the reply exists.
* Tool calls of the model become *proposed actions* on the reply. Nothing runs until
  the user confirms one; ``confirm_action`` then executes it with the regular services
  (projects, generations, presets) and records the result or the error. ``open_studio``
  returns a link the client opens.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models.generation_assistant import (
    CONVERSATION_TITLE_MAX_LENGTH,
    AssistantConversation,
    AssistantMessage,
)
from app.models.users import User
from app.services import generation as generation_service
from app.services import generation_presets as presets_service
from app.services import generation_providers as providers
from app.services import projects as projects_service
from app.services.assistant_agents import AGENTS, STUDIOS, TOOLS, summarize, validate_arguments
from app.services.generation_engines import GenerationEngineError

# Messages of the conversation sent back to the model with each new message.
HISTORY_MESSAGES = 20
UNAVAILABLE_MESSAGE = (
    "L'assistant n'est pas configuré sur ce serveur : aucun fournisseur de texte (LLM) n'est "
    "activé."
)


class AssistantError(Exception):
    def __init__(self, status_code: int, code: str, message: str, **extra: object) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.extra = extra


def require_llm() -> None:
    if not providers.text_available():
        raise AssistantError(503, "assistant_unavailable", UNAVAILABLE_MESSAGE)


def check_quota(db: Session, owner_id: uuid.UUID) -> None:
    limit = providers.provider_settings().assistant_quota_per_day
    if limit <= 0:
        return
    since = datetime.now(UTC) - timedelta(hours=24)
    used = db.scalar(
        select(func.count())
        .select_from(AssistantMessage)
        .where(
            AssistantMessage.owner_id == owner_id,
            AssistantMessage.role == "user",
            AssistantMessage.created_at >= since,
        )
    )
    if (used or 0) >= limit:
        raise AssistantError(
            429,
            "assistant_quota_exceeded",
            f"Ton quota d'assistant est de {limit} messages par 24 heures sur ce serveur.",
            limit=limit,
        )


# --- Conversations -------------------------------------------------------------------


def get_owned(
    db: Session, conversation_id: uuid.UUID, owner_id: uuid.UUID
) -> AssistantConversation:
    conversation = db.get(AssistantConversation, conversation_id)
    if conversation is None or conversation.owner_id != owner_id:
        raise AssistantError(404, "not_found", "Conversation introuvable.")
    return conversation


def list_conversations(
    db: Session, owner_id: uuid.UUID, limit: int = 50
) -> list[AssistantConversation]:
    return list(
        db.scalars(
            select(AssistantConversation)
            .where(AssistantConversation.owner_id == owner_id)
            .order_by(AssistantConversation.updated_at.desc(), AssistantConversation.id.desc())
            .limit(limit)
        )
    )


def messages_of(db: Session, conversation: AssistantConversation) -> list[AssistantMessage]:
    return list(
        db.scalars(
            select(AssistantMessage)
            .where(AssistantMessage.conversation_id == conversation.id)
            .order_by(AssistantMessage.created_at, AssistantMessage.id)
        )
    )


def create_conversation(
    db: Session, owner_id: uuid.UUID, *, agent: str, title: str | None
) -> AssistantConversation:
    require_llm()
    if agent not in AGENTS:
        raise AssistantError(422, "unknown_agent", "Cet agent n'existe pas.")
    conversation = AssistantConversation(
        owner_id=owner_id,
        agent=agent,
        title=(title or AGENTS[agent].name)[:CONVERSATION_TITLE_MAX_LENGTH],
    )
    db.add(conversation)
    db.commit()
    return conversation


def delete_conversation(db: Session, conversation: AssistantConversation) -> None:
    db.delete(conversation)
    db.commit()


def _actions_of(reply: providers.ChatReply, allowed: tuple[str, ...]) -> list[dict[str, Any]]:
    actions = []
    for call in reply.tool_calls[:5]:
        action: dict[str, Any] = {
            "id": str(uuid.uuid4()),
            "tool": call.name,
            "arguments": {},
            "summary": call.name,
            "status": "proposed",
            "result": None,
            "error": None,
        }
        if call.name not in allowed or call.name not in TOOLS:
            action.update(status="invalid", error="Cet agent ne peut pas utiliser cet outil.")
        else:
            try:
                arguments = validate_arguments(call.name, call.arguments)
                action.update(arguments=arguments, summary=summarize(call.name, arguments))
            except ValidationError:
                action.update(
                    status="invalid",
                    error="L'assistant a proposé cette action avec des valeurs invalides.",
                )
        actions.append(action)
    return actions


def send_message(
    db: Session, conversation: AssistantConversation, *, content: str
) -> tuple[AssistantMessage, AssistantMessage]:
    """Ask the LLM; store the user's message and the reply together; commits."""
    require_llm()
    check_quota(db, conversation.owner_id)
    agent = AGENTS.get(conversation.agent, AGENTS["director"])
    history = messages_of(db, conversation)[-HISTORY_MESSAGES:]
    chat_messages = [providers.ChatMessage("system", agent.system_prompt())]
    chat_messages += [providers.ChatMessage(m.role, m.content) for m in history]
    chat_messages.append(providers.ChatMessage("user", content))
    try:
        reply = providers.chat(chat_messages, agent.tool_specs())
    except GenerationEngineError as error:
        status = 503 if error.code == "generation_engine_unavailable" else 502
        code = "assistant_unavailable" if status == 503 else "assistant_provider_failed"
        raise AssistantError(status, code, error.message) from error
    actions = _actions_of(reply, agent.tools)
    text = reply.content.strip()
    if not text and not actions:
        raise AssistantError(
            502, "assistant_provider_failed", "Le modèle a renvoyé une réponse vide."
        )
    user_message = AssistantMessage(
        conversation_id=conversation.id,
        owner_id=conversation.owner_id,
        role="user",
        content=content,
        actions=[],
    )
    db.add(user_message)
    db.flush()
    answer = AssistantMessage(
        conversation_id=conversation.id,
        owner_id=conversation.owner_id,
        role="assistant",
        content=text,
        provider=reply.provider[:50],
        actions=actions,
    )
    db.add(answer)
    if conversation.title == agent.name and not history:
        conversation.title = content[:CONVERSATION_TITLE_MAX_LENGTH]
    conversation.updated_at = datetime.now(UTC)
    db.commit()
    return user_message, answer


# --- Actions --------------------------------------------------------------------------


def _find_action(
    db: Session, conversation: AssistantConversation, action_id: uuid.UUID
) -> tuple[AssistantMessage, int]:
    for message in messages_of(db, conversation):
        for index, action in enumerate(message.actions or []):
            if action.get("id") == str(action_id):
                return message, index
    raise AssistantError(404, "not_found", "Action introuvable.")


def _execute(
    db: Session, settings: Settings, user: User, tool: str, args: dict[str, Any]
) -> dict[str, Any]:
    if tool == "create_project":
        project = projects_service.create_project(db, user, name=args["name"], kind=args["kind"])
        db.commit()
        return {"project_id": str(project.id), "href": "/project-management"}
    if tool == "start_generation":
        parameters = {k: v for k, v in args.items() if k != "prompt"}
        try:
            generation, _created = generation_service.create_generation(
                db,
                settings,
                owner_id=user.id,
                request=generation_service.GenerationRequest(
                    kind="image",
                    prompt=args["prompt"],
                    parameters=parameters,
                    input_media_ids=[],
                    project_id=None,
                ),
            )
        except generation_service.GenerationError as error:
            raise AssistantError(error.status_code, error.code, error.message) from error
        return {"generation_id": str(generation.id), "href": "/image-generation"}
    if tool == "save_preset":
        parameters = {k: v for k, v in args.items() if k not in ("name", "prompt")}
        try:
            preset = presets_service.create_preset(
                db,
                user.id,
                name=args["name"],
                kind="image",
                prompt=args["prompt"],
                parameters=parameters,
            )
        except generation_service.GenerationError as error:
            raise AssistantError(error.status_code, error.code, error.message) from error
        return {"preset_id": str(preset.id), "href": "/image-generation"}
    if tool == "open_studio":
        return {"href": f"/{args['studio']}", "label": STUDIOS[args["studio"]]}
    raise AssistantError(422, "unknown_tool", "Cette action ne peut pas être exécutée.")


def decide_action(
    db: Session,
    settings: Settings,
    user: User,
    conversation: AssistantConversation,
    action_id: uuid.UUID,
    *,
    confirm: bool,
) -> AssistantMessage:
    """Confirm (execute) or reject a proposed action; commits. 409 if already decided."""
    message, index = _find_action(db, conversation, action_id)
    actions = [dict(a) for a in message.actions]
    action = actions[index]
    if action.get("status") != "proposed":
        raise AssistantError(409, "action_already_decided", "Cette action a déjà été tranchée.")
    if not confirm:
        action["status"] = "rejected"
    else:
        try:
            action["result"] = _execute(db, settings, user, action["tool"], action["arguments"])
            action["status"] = "done"
        except AssistantError as error:
            db.rollback()
            action["status"] = "failed"
            action["error"] = error.message
            message = db.get(AssistantMessage, message.id)  # type: ignore[assignment]
    message.actions = actions
    message.updated_at = datetime.now(UTC)
    db.commit()
    return message
