"""Multi-provider layer: registry, capabilities, selection, fallback (GEN multi-model).

Every model the studio can use is a *provider* adapter declared here with what it
can do (``Capability``), where it runs (local or remote), and a declared quality and
cost. Providers are **off by default**: each one is enabled only by server-side
environment variables (``ProviderSettings``), so a fresh install has none and the API
says "not configured" honestly. The adapters are real HTTP clients:

* ``a1111`` - a local AUTOMATIC1111 / SD WebUI server (``--api``): text-to-image and
  image-to-image, real progress from ``/sdapi/v1/progress``.
* ``comfyui`` - a local ComfyUI server: text-to-image and image-to-image with a
  built-in Stable Diffusion workflow (or the owner's own API-format workflow files).
* ``ollama`` - a local Ollama server: text / LLM for the assistant.
* ``openai_compatible`` - any OpenAI-compatible endpoint (images and chat) with a key
  the owner sets on the server. Never enabled by default: it needs
  ``GENERATION_OPENAI_ENABLED=true`` as well as a URL and a key, because it may cost
  money (the studio itself never spends anything).

Selection: the providers that are configured and declare the needed capability,
ordered by ``GENERATION_PROVIDER_ORDER`` if set, else by the ``GENERATION_SELECTION``
policy (``cost``: lowest declared cost first, then quality; ``quality``: the reverse).
A provider found unreachable recently goes last. A request may name a preferred
provider, tried first. When a provider fails with a retryable or connection error, the
next one is tried (ordered fallback); a definitive error stops there.

``ProviderRouter`` exposes all this as one ``GenerationEngine`` (name ``auto``), used
by ``get_engine`` when GENERATION_ENGINE is not set. Tests use fake local HTTP
servers (backend/tests only); nothing here is ever simulated.
"""

from __future__ import annotations

import importlib
import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.services.generation_engines import (
    EngineContext,
    GenerationEngineError,
    GenerationOutput,
    GenerationTask,
)
from app.services.generation_provider_http import ProviderError

logger = logging.getLogger("app.generation.providers")

ROUTER_NAME = "auto"
# A failed probe keeps a provider "unreachable" (and last in the order) this long.
PROBE_TTL_SECONDS = 30.0
PROBE_TIMEOUT_SECONDS = 3.0


class Capability(StrEnum):
    TEXT_TO_IMAGE = "text_to_image"
    IMAGE_TO_IMAGE = "image_to_image"
    STYLE_REFERENCE = "style_reference"
    VIDEO = "video"
    TEXT = "text"


class ProviderSettings(BaseSettings):
    """Server-side configuration of the providers (environment or backend/.env)."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    generation_provider_order: str = ""
    generation_selection: str = Field(default="cost", pattern="^(cost|quality)$")
    generation_base_size: int = Field(default=1024, ge=256, le=2048)
    generation_quota_per_day: int = Field(default=50, ge=0, le=100_000)
    assistant_quota_per_day: int = Field(default=200, ge=0, le=100_000)

    generation_a1111_url: str = ""
    generation_a1111_quality: int = Field(default=3, ge=1, le=5)
    generation_a1111_timeout_seconds: float = Field(default=600, gt=0, le=3600)

    generation_comfyui_url: str = ""
    generation_comfyui_checkpoint: str = ""
    generation_comfyui_workflow: str = ""
    generation_comfyui_img2img_workflow: str = ""
    generation_comfyui_quality: int = Field(default=3, ge=1, le=5)
    generation_comfyui_timeout_seconds: float = Field(default=600, gt=0, le=3600)

    assistant_ollama_url: str = ""
    assistant_ollama_model: str = ""
    assistant_ollama_quality: int = Field(default=3, ge=1, le=5)
    assistant_ollama_timeout_seconds: float = Field(default=180, gt=0, le=3600)

    generation_openai_enabled: bool = False
    generation_openai_base_url: str = ""
    generation_openai_api_key: str = Field(default="", repr=False)
    generation_openai_image_model: str = ""
    generation_openai_chat_model: str = ""
    generation_openai_quality: int = Field(default=4, ge=1, le=5)
    generation_openai_cost: float | None = Field(default=None, ge=0)
    generation_openai_timeout_seconds: float = Field(default=180, gt=0, le=3600)

    @field_validator("generation_openai_cost", mode="before")
    @classmethod
    def _empty_cost(cls, value: object) -> object:
        return None if value == "" else value


_override: ProviderSettings | None = None


def provider_settings() -> ProviderSettings:
    """The current provider configuration (read fresh, so a restart is not needed)."""
    return _override if _override is not None else ProviderSettings()


def configure_provider_settings(settings: ProviderSettings | None) -> None:
    """Replace the configuration (tests); ``None`` goes back to the environment."""
    global _override
    _override = settings
    clear_probe_cache()


# --- Provider interface -------------------------------------------------------------


@dataclass(frozen=True)
class ChatMessage:
    role: str  # system, user, assistant, tool
    content: str


@dataclass(frozen=True)
class ToolSpec:
    """A tool the model may *propose*; the user confirms before anything runs."""

    name: str
    description: str
    parameters: dict[str, Any]


@dataclass(frozen=True)
class ToolCall:
    name: str
    arguments: dict[str, Any]


@dataclass(frozen=True)
class ChatReply:
    provider: str
    content: str
    tool_calls: list[ToolCall] = field(default_factory=list)


class Provider:
    """Base class of the adapters."""

    name: str = ""
    label: str = ""
    location: str = "local"  # local | remote
    quality: int = 3
    cost: float | None = 0.0  # declared cost per request; None = unknown
    capabilities: frozenset[Capability] = frozenset()

    def probe(self, timeout: float) -> None:
        """Raise ProviderError when the provider cannot be used right now."""
        raise NotImplementedError

    def generate(self, task: GenerationTask, context: EngineContext) -> GenerationOutput:
        raise ProviderError("capability_unsupported", f"{self.name} ne génère pas de médias.")

    def chat(self, messages: list[ChatMessage], tools: list[ToolSpec]) -> ChatReply:
        raise ProviderError("capability_unsupported", f"{self.name} ne fait pas de conversation.")


@dataclass(frozen=True)
class ProviderSpec:
    name: str
    label: str
    location: str
    capabilities: frozenset[Capability]
    setup: tuple[str, ...]  # environment variables that enable it
    build: Callable[[ProviderSettings], Provider | None]  # None: not configured
    note: str = ""


PROVIDER_SPECS: dict[str, ProviderSpec] = {}
# Modules declaring provider specs (each calls register_provider at import).
PROVIDER_MODULES: tuple[str, ...] = (
    "app.services.generation_provider_a1111",
    "app.services.generation_provider_comfyui",
    "app.services.generation_provider_ollama",
    "app.services.generation_provider_openai",
)


def register_provider(spec: ProviderSpec) -> None:
    PROVIDER_SPECS[spec.name] = spec


def load_providers() -> dict[str, ProviderSpec]:
    for module in PROVIDER_MODULES:
        importlib.import_module(module)
    return PROVIDER_SPECS


# --- Status -------------------------------------------------------------------------


@dataclass(frozen=True)
class ProviderState:
    name: str
    label: str
    location: str
    capabilities: list[str]
    status: str  # not_configured | misconfigured | unreachable | available
    message: str
    quality: int | None
    cost: float | None
    setup: list[str]
    note: str


_probe_lock = threading.Lock()
_probes: dict[str, tuple[float, str | None]] = {}  # name -> (time, error message or None)


def clear_probe_cache() -> None:
    with _probe_lock:
        _probes.clear()


def _mark(name: str, error: str | None) -> None:
    with _probe_lock:
        _probes[name] = (time.monotonic(), error)


def _recent_failure(name: str) -> str | None:
    with _probe_lock:
        entry = _probes.get(name)
    if entry is None or time.monotonic() - entry[0] > PROBE_TTL_SECONDS:
        return None
    return entry[1]


def _build(spec: ProviderSpec, settings: ProviderSettings) -> tuple[Provider | None, str | None]:
    try:
        return spec.build(settings), None
    except ValueError as error:
        return None, str(error)


def configured_providers(settings: ProviderSettings | None = None) -> list[Provider]:
    settings = settings or provider_settings()
    providers = []
    for spec in load_providers().values():
        provider, _problem = _build(spec, settings)
        if provider is not None:
            providers.append(provider)
    return providers


def provider_states(
    settings: ProviderSettings | None = None, *, probe: bool = True
) -> list[ProviderState]:
    """Every known provider and its state; configured ones are probed (cached)."""
    settings = settings or provider_settings()
    states = []
    for spec in load_providers().values():
        provider, problem = _build(spec, settings)
        status, message, quality, cost = (
            "not_configured",
            "Non configuré sur ce serveur.",
            None,
            None,
        )
        if problem is not None:
            status, message = "misconfigured", problem
        elif provider is not None:
            quality, cost = provider.quality, provider.cost
            status, message = "available", "Configured."
            if probe:
                error = _probe(provider)
                if error is not None:
                    status, message = "unreachable", error
        states.append(
            ProviderState(
                name=spec.name,
                label=spec.label,
                location=spec.location,
                capabilities=sorted(
                    c.value for c in (provider.capabilities if provider else spec.capabilities)
                ),
                status=status,
                message=message,
                quality=quality,
                cost=cost,
                setup=list(spec.setup),
                note=spec.note,
            )
        )
    return states


def _probe(provider: Provider) -> str | None:
    with _probe_lock:
        entry = _probes.get(provider.name)
    if entry is not None and time.monotonic() - entry[0] <= PROBE_TTL_SECONDS:
        return entry[1]
    try:
        provider.probe(PROBE_TIMEOUT_SECONDS)
        error = None
    except ProviderError as exc:
        error = exc.message
    _mark(provider.name, error)
    return error


# --- Selection ----------------------------------------------------------------------


def _order_key(settings: ProviderSettings) -> Callable[[Provider], tuple]:
    explicit = [n.strip() for n in settings.generation_provider_order.split(",") if n.strip()]

    def key(provider: Provider) -> tuple:
        cost = provider.cost if provider.cost is not None else float("inf")
        rank = explicit.index(provider.name) if provider.name in explicit else len(explicit)
        policy = (
            (-provider.quality, cost)
            if settings.generation_selection == "quality"
            else (cost, -provider.quality)
        )
        return (rank, *policy, provider.name)

    return key


def candidates(
    capability: Capability,
    *,
    preferred: str | None = None,
    settings: ProviderSettings | None = None,
    also: frozenset[Capability] = frozenset(),
) -> list[Provider]:
    """Configured providers able to do ``capability`` (and ``also``), in trial order."""
    settings = settings or provider_settings()
    needed = {capability, *also}
    found = [p for p in configured_providers(settings) if needed <= p.capabilities]
    found.sort(key=_order_key(settings))
    # Recently unreachable providers are still tried, but last.
    found.sort(key=lambda p: _recent_failure(p.name) is not None)
    if preferred:
        found.sort(key=lambda p: p.name != preferred)
    return found


def capability_for(kind: str, has_inputs: bool) -> Capability:
    if kind == "video":
        return Capability.VIDEO
    return Capability.IMAGE_TO_IMAGE if has_inputs else Capability.TEXT_TO_IMAGE


def _run_with_fallback(
    providers: list[Provider], call: Callable[[Provider], Any], what: str
) -> Any:
    errors: list[ProviderError] = []
    for provider in providers:
        try:
            result = call(provider)
        except ProviderError as error:
            if error.unreachable:
                _mark(provider.name, error.message)
            logger.warning("provider %s failed (%s): %s", provider.name, error.code, error.message)
            errors.append(error)
            if error.retryable or error.unreachable:
                continue
            raise GenerationEngineError(error.code, error.message, retryable=False) from error
        _mark(provider.name, None)
        return result
    if not errors:
        raise GenerationEngineError(
            "generation_engine_unavailable",
            (f"Aucun fournisseur de ce serveur ne peut faire {what}."),
        )
    last = errors[-1]
    raise GenerationEngineError(
        "providers_failed",
        (
            f"Tous les fournisseurs capables de faire {what} ont échoué. Dernière erreur : "
            f"{last.message}"
        ),
        retryable=all(e.retryable for e in errors),
    )


class ProviderRouter:
    """The configured providers seen as one generation engine (name ``auto``)."""

    name = ROUTER_NAME

    def __init__(self, settings: ProviderSettings | None = None) -> None:
        self.settings = settings or provider_settings()

    def kinds(self) -> frozenset[str]:
        kinds = set()
        for provider in configured_providers(self.settings):
            if provider.capabilities & {Capability.TEXT_TO_IMAGE, Capability.IMAGE_TO_IMAGE}:
                kinds.add("image")
            if Capability.VIDEO in provider.capabilities:
                kinds.add("video")
        return frozenset(kinds)

    def unsupported_reason(
        self, kind: str, *, inputs: int, style_references: int, preferred: str | None
    ) -> str | None:
        """Why this request cannot be served by the configured providers, or None."""
        capability = capability_for(kind, inputs > style_references)
        also = frozenset({Capability.STYLE_REFERENCE}) if style_references else frozenset()
        found = candidates(capability, settings=self.settings, also=also)
        if preferred and preferred != ROUTER_NAME:
            if preferred not in {p.name for p in configured_providers(self.settings)}:
                return f"Le fournisseur {preferred} n'est pas configuré sur ce serveur."
            if preferred not in {p.name for p in found}:
                return f"Le fournisseur {preferred} ne peut pas faire {capability.value}."
        if not found:
            extra = " avec des références de style" if style_references else ""
            return f"Aucun fournisseur de ce serveur ne peut faire {capability.value}{extra}."
        return None

    def generate(self, task: GenerationTask, context: EngineContext) -> GenerationOutput:
        style = int(task.parameters.get("style_reference_count", 0) or 0)
        capability = capability_for(task.kind, len(task.inputs) > style)
        also = frozenset({Capability.STYLE_REFERENCE}) if style else frozenset()
        preferred = task.engine if task.engine and task.engine != ROUTER_NAME else None
        providers = candidates(capability, preferred=preferred, settings=self.settings, also=also)

        def call(provider: Provider) -> GenerationOutput:
            output = provider.generate(task, context)
            return GenerationOutput(
                data=output.data,
                content_type=output.content_type,
                width=output.width,
                height=output.height,
                duration_ms=output.duration_ms,
                provider=provider.name,
            )

        return _run_with_fallback(providers, call, capability.value)


def router_if_configured(settings: ProviderSettings | None = None) -> ProviderRouter | None:
    router = ProviderRouter(settings)
    return router if router.kinds() else None


def chat(
    messages: list[ChatMessage],
    tools: list[ToolSpec],
    *,
    preferred: str | None = None,
    settings: ProviderSettings | None = None,
) -> ChatReply:
    """Ask the configured LLM providers, with ordered fallback; raises GenerationEngineError."""
    providers = candidates(Capability.TEXT, preferred=preferred, settings=settings)
    return _run_with_fallback(providers, lambda p: p.chat(messages, tools), "text")


def text_available(settings: ProviderSettings | None = None) -> bool:
    return bool(candidates(Capability.TEXT, settings=settings))


# --- Helpers for adapters -------------------------------------------------------------


def target_size(parameters: dict[str, Any], base: int) -> tuple[int, int] | None:
    """Width and height requested, or computed from the aspect ratio (multiples of 64)."""
    width, height = parameters.get("width"), parameters.get("height")
    if isinstance(width, int) and isinstance(height, int):
        return width, height
    ratio = parameters.get("aspect_ratio")
    if not isinstance(ratio, str) or ":" not in ratio:
        return None
    a, b = (int(x) for x in ratio.split(":", 1))
    area = base * base
    w = (area * a / b) ** 0.5
    h = w * b / a

    def snap(value: float) -> int:
        return max(64, int(round(value / 64)) * 64)

    return snap(w), snap(h)


def measure_image(data: bytes) -> tuple[int | None, int | None]:
    try:
        import io

        from PIL import Image

        with Image.open(io.BytesIO(data)) as image:
            return image.width, image.height
    except Exception:  # noqa: BLE001 - the media job validates the file anyway
        return None, None


def image_content_type(data: bytes) -> str:
    """The image type from its first bytes (PNG, JPEG or WebP); PNG if unknown."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return "image/png"
