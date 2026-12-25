"""Ollama adapter (local LLM over HTTP) for the AI Creative Director.

Enabled by ``ASSISTANT_OLLAMA_URL`` (for example http://127.0.0.1:11434) and
``ASSISTANT_OLLAMA_MODEL`` (a model pulled on that server, for example ``llama3.1``).
Uses ``POST /api/chat`` without streaming. Tools are sent in Ollama's native format;
a model without tool support is asked again without tools (it then only answers).
"""

from __future__ import annotations

from typing import Any

from app.services.generation_provider_http import ProviderError, check_base_url, request_json
from app.services.generation_providers import (
    Capability,
    ChatMessage,
    ChatReply,
    Provider,
    ProviderSettings,
    ProviderSpec,
    ToolCall,
    ToolSpec,
    register_provider,
)


def tool_payload(tools: list[ToolSpec]) -> list[dict[str, Any]]:
    return [
        {
            "type": "function",
            "function": {"name": t.name, "description": t.description, "parameters": t.parameters},
        }
        for t in tools
    ]


class OllamaProvider(Provider):
    name = "ollama"
    label = "Ollama (LLM local)"
    location = "local"
    cost = 0.0
    capabilities = frozenset({Capability.TEXT})

    def __init__(self, url: str, model: str, quality: int, timeout: float) -> None:
        self.url = url
        self.model = model
        self.quality = quality
        self.timeout = timeout

    def probe(self, timeout: float) -> None:
        tags = request_json("GET", f"{self.url}/api/tags", timeout=timeout)
        models = tags.get("models") if isinstance(tags, dict) else None
        names = {m.get("name") for m in models or [] if isinstance(m, dict)}
        names |= {str(n).split(":", 1)[0] for n in names if n}
        if self.model not in names and f"{self.model}:latest" not in names:
            raise ProviderError(
                "model_missing",
                (f"Le modèle {self.model} n'est pas téléchargé sur le serveur Ollama."),
            )

    def chat(self, messages: list[ChatMessage], tools: list[ToolSpec]) -> ChatReply:
        body: dict[str, Any] = {
            "model": self.model,
            "stream": False,
            "messages": [{"role": m.role, "content": m.content} for m in messages],
        }
        if tools:
            body["tools"] = tool_payload(tools)
        try:
            answer = request_json(
                "POST", f"{self.url}/api/chat", json_body=body, timeout=self.timeout
            )
        except ProviderError as error:
            # Models without tool support answer 400 "... does not support tools".
            if not tools or error.status != 400:
                raise
            body.pop("tools")
            answer = request_json(
                "POST", f"{self.url}/api/chat", json_body=body, timeout=self.timeout
            )
        message = answer.get("message") if isinstance(answer, dict) else None
        if not isinstance(message, dict):
            raise ProviderError("provider_invalid_response", "Ollama n'a renvoyé aucun message.")
        calls = []
        for raw in message.get("tool_calls") or []:
            function = raw.get("function") if isinstance(raw, dict) else None
            if isinstance(function, dict) and isinstance(function.get("name"), str):
                arguments = function.get("arguments")
                calls.append(
                    ToolCall(function["name"], arguments if isinstance(arguments, dict) else {})
                )
        return ChatReply(
            provider=self.name, content=str(message.get("content") or ""), tool_calls=calls
        )


def build(settings: ProviderSettings) -> OllamaProvider | None:
    url, model = settings.assistant_ollama_url.strip(), settings.assistant_ollama_model.strip()
    if not url and not model:
        return None
    if not url or not model:
        raise ValueError("Définis ASSISTANT_OLLAMA_URL et ASSISTANT_OLLAMA_MODEL.")
    return OllamaProvider(
        check_base_url(url),
        model,
        settings.assistant_ollama_quality,
        settings.assistant_ollama_timeout_seconds,
    )


register_provider(
    ProviderSpec(
        name=OllamaProvider.name,
        label=OllamaProvider.label,
        location="local",
        capabilities=OllamaProvider.capabilities,
        setup=("ASSISTANT_OLLAMA_URL", "ASSISTANT_OLLAMA_MODEL"),
        build=build,
        note=(
            "Installe Ollama, télécharge un modèle (ollama pull llama3.1), puis définis "
            "ASSISTANT_OLLAMA_URL=http://127.0.0.1:11434 et ASSISTANT_OLLAMA_MODEL=llama3.1."
        ),
    )
)
