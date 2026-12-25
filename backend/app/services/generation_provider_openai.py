"""Generic OpenAI-compatible adapter (images and chat), never enabled by default.

Needs ``GENERATION_OPENAI_ENABLED=true`` *and* ``GENERATION_OPENAI_BASE_URL`` and
``GENERATION_OPENAI_API_KEY`` (a key the owner sets on the server; it never reaches
the browser), plus ``GENERATION_OPENAI_IMAGE_MODEL`` and/or
``GENERATION_OPENAI_CHAT_MODEL``. A remote service may bill its owner: the studio
never enables it on its own, and ``GENERATION_OPENAI_COST`` lets the owner declare a
cost so the router prefers free local providers. Works with local OpenAI-compatible
servers too (LocalAI, vLLM, llama.cpp server), where the key may be any value.
"""

from __future__ import annotations

import base64
import binascii
import json
from typing import Any

from app.services.generation_engines import EngineContext, GenerationOutput, GenerationTask
from app.services.generation_provider_http import ProviderError, check_base_url, request_json
from app.services.generation_provider_ollama import tool_payload
from app.services.generation_providers import (
    Capability,
    ChatMessage,
    ChatReply,
    Provider,
    ProviderSettings,
    ProviderSpec,
    ToolCall,
    ToolSpec,
    image_content_type,
    measure_image,
    register_provider,
    target_size,
)


class OpenAICompatibleProvider(Provider):
    name = "openai_compatible"
    label = "API compatible OpenAI (clé du propriétaire)"
    location = "remote"

    def __init__(
        self,
        url: str,
        key: str,
        *,
        image_model: str,
        chat_model: str,
        quality: int,
        cost: float | None,
        timeout: float,
        base_size: int,
    ) -> None:
        self.url = url
        self._key = key
        self.image_model = image_model
        self.chat_model = chat_model
        self.quality = quality
        self.cost = cost
        self.timeout = timeout
        self.base_size = base_size
        caps = set()
        if image_model:
            caps.add(Capability.TEXT_TO_IMAGE)
        if chat_model:
            caps.add(Capability.TEXT)
        self.capabilities = frozenset(caps)

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._key}"}

    def probe(self, timeout: float) -> None:
        request_json("GET", f"{self.url}/models", headers=self._headers(), timeout=timeout)

    def generate(self, task: GenerationTask, context: EngineContext) -> GenerationOutput:
        if task.inputs:
            raise ProviderError(
                "capability_unsupported", "Ce fournisseur n'accepte pas d'images d'entrée."
            )
        body: dict[str, Any] = {
            "model": self.image_model,
            "prompt": task.prompt,
            "n": 1,
            "response_format": "b64_json",
        }
        size = target_size(task.parameters, self.base_size)
        if size is not None:
            body["size"] = f"{size[0]}x{size[1]}"
        context.check_cancelled()
        answer = request_json(
            "POST",
            f"{self.url}/images/generations",
            json_body=body,
            headers=self._headers(),
            timeout=self.timeout,
        )
        items = answer.get("data") if isinstance(answer, dict) else None
        encoded = (
            items[0].get("b64_json")
            if isinstance(items, list) and items and isinstance(items[0], dict)
            else None
        )
        if not isinstance(encoded, str):
            raise ProviderError(
                "provider_invalid_response", "Le fournisseur n'a renvoyé aucune image base64."
            )
        try:
            data = base64.b64decode(encoded, validate=True)
        except (binascii.Error, ValueError) as error:
            raise ProviderError(
                "provider_invalid_response", "L'image n'est pas un base64 valide."
            ) from error
        width, height = measure_image(data)
        context.progress(100)
        return GenerationOutput(
            data=data, content_type=image_content_type(data), width=width, height=height
        )

    def chat(self, messages: list[ChatMessage], tools: list[ToolSpec]) -> ChatReply:
        body: dict[str, Any] = {
            "model": self.chat_model,
            "messages": [{"role": m.role, "content": m.content} for m in messages],
        }
        if tools:
            body["tools"] = tool_payload(tools)
        answer = request_json(
            "POST",
            f"{self.url}/chat/completions",
            json_body=body,
            headers=self._headers(),
            timeout=self.timeout,
        )
        choices = answer.get("choices") if isinstance(answer, dict) else None
        message = (
            choices[0].get("message")
            if isinstance(choices, list) and choices and isinstance(choices[0], dict)
            else None
        )
        if not isinstance(message, dict):
            raise ProviderError(
                "provider_invalid_response", ("Le fournisseur n'a renvoyé aucun message.")
            )
        calls = []
        for raw in message.get("tool_calls") or []:
            function = raw.get("function") if isinstance(raw, dict) else None
            if not isinstance(function, dict) or not isinstance(function.get("name"), str):
                continue
            arguments = function.get("arguments")
            if isinstance(arguments, str):
                try:
                    arguments = json.loads(arguments)
                except ValueError:
                    arguments = {}
            calls.append(
                ToolCall(function["name"], arguments if isinstance(arguments, dict) else {})
            )
        return ChatReply(
            provider=self.name, content=str(message.get("content") or ""), tool_calls=calls
        )


def build(settings: ProviderSettings) -> OpenAICompatibleProvider | None:
    if not settings.generation_openai_enabled:
        return None
    url = settings.generation_openai_base_url.strip()
    key = settings.generation_openai_api_key.strip()
    image_model = settings.generation_openai_image_model.strip()
    chat_model = settings.generation_openai_chat_model.strip()
    if not url or not key:
        raise ValueError(
            "Définis GENERATION_OPENAI_BASE_URL et GENERATION_OPENAI_API_KEY sur le serveur."
        )
    if not image_model and not chat_model:
        raise ValueError(
            "Définis GENERATION_OPENAI_IMAGE_MODEL et/ou GENERATION_OPENAI_CHAT_MODEL."
        )
    return OpenAICompatibleProvider(
        check_base_url(url),
        key,
        image_model=image_model,
        chat_model=chat_model,
        quality=settings.generation_openai_quality,
        cost=settings.generation_openai_cost,
        timeout=settings.generation_openai_timeout_seconds,
        base_size=settings.generation_base_size,
    )


register_provider(
    ProviderSpec(
        name=OpenAICompatibleProvider.name,
        label=OpenAICompatibleProvider.label,
        location="remote",
        capabilities=frozenset({Capability.TEXT_TO_IMAGE, Capability.TEXT}),
        setup=(
            "GENERATION_OPENAI_ENABLED",
            "GENERATION_OPENAI_BASE_URL",
            "GENERATION_OPENAI_API_KEY",
            "GENERATION_OPENAI_IMAGE_MODEL",
            "GENERATION_OPENAI_CHAT_MODEL",
        ),
        build=build,
        note=(
            "Désactivé par défaut. Un service distant peut facturer son propriétaire : active-le "
            "seulement avec ta propre clé, sur le serveur. Les serveurs locaux compatibles OpenAI "
            "marchent aussi."
        ),
    )
)
