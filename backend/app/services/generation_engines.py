"""Generation engines (G2): one replaceable adapter per engine, chosen by configuration.

Like ``get_storage`` (app/services/storage.py), every caller goes through
``get_engine(settings)``, which builds the adapter named by the GENERATION_ENGINE
setting. No adapter is registered in the application: running a model is an owner
decision (license, hardware, cost, data retention; docs/research/studios-first-work.md
G5). So by default there is no engine, the API refuses new generations with 503
``generation_engine_unavailable`` and no output is ever produced. Fabricated output
(placeholder images, simulated progress) is never acceptable: an engine reports only
real progress and returns only what its model produced.

Adding an engine: implement ``GenerationEngine`` in a module of this package
(app/services/generation_engine_<name>.py), call ``register_engine("<name>", factory)``
there, import it from ``ENGINE_MODULES`` below and set GENERATION_ENGINE=<name>.
Tests register a fake engine (backend/tests only).
"""

from __future__ import annotations

import contextlib
import importlib
import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, BinaryIO, Protocol, runtime_checkable

from app.core.config import Settings

logger = logging.getLogger("app.generation")

# Modules defining engine adapters (each calls register_engine); none yet.
ENGINE_MODULES: tuple[str, ...] = ()


@dataclass(frozen=True)
class InputMedia:
    """A ready media of the owner given as input; ``open`` yields a seekable file."""

    media_id: uuid.UUID
    content_type: str
    width: int | None
    height: int | None
    duration_ms: int | None
    open: Callable[[], contextlib.AbstractContextManager[BinaryIO]]


@dataclass(frozen=True)
class GenerationTask:
    """What an engine is asked to produce (already validated by the API)."""

    generation_id: uuid.UUID
    kind: str
    prompt: str
    parameters: dict[str, Any]
    inputs: list[InputMedia] = field(default_factory=list)
    # Engine or provider recorded on the request (a preferred provider for ``auto``).
    engine: str | None = None


@dataclass(frozen=True)
class EngineContext:
    """Callbacks of the running job.

    ``progress(value)`` records real progress (0-100) and raises when the job was
    cancelled; ``check_cancelled()`` only raises. An engine must let these exceptions
    propagate, and must call one of them regularly during long work.
    """

    progress: Callable[[int], None]
    check_cancelled: Callable[[], None]


@dataclass(frozen=True)
class GenerationOutput:
    """The file an engine produced, stored as a new media of the owner."""

    data: bytes
    content_type: str
    width: int | None = None
    height: int | None = None
    duration_ms: int | None = None
    # The provider that actually produced it (multi-provider router), if known.
    provider: str | None = None


class GenerationEngineError(Exception):
    """An engine failure with a stable code; ``retryable=False`` fails the job at once."""

    def __init__(self, code: str, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable


@runtime_checkable
class GenerationEngine(Protocol):
    """Interface of an engine adapter."""

    name: str

    def kinds(self) -> frozenset[str]:
        """The generation kinds (image, video) this engine can produce."""
        ...

    def generate(self, task: GenerationTask, context: EngineContext) -> GenerationOutput:
        """Produce the output, or raise GenerationEngineError."""
        ...


EngineFactory = Callable[[Settings], GenerationEngine]

# name -> factory. Empty in the application: no engine is configured by default.
ENGINE_FACTORIES: dict[str, EngineFactory] = {}


def register_engine(name: str, factory: EngineFactory) -> None:
    ENGINE_FACTORIES[name] = factory


def load_engines() -> None:
    for module in ENGINE_MODULES:
        importlib.import_module(module)


def get_engine(settings: Settings) -> GenerationEngine | None:
    """The engine configured for this process, or None (the default).

    GENERATION_ENGINE names a single registered engine. Without it, the provider
    router (app/services/generation_providers.py) is used when at least one media
    provider is enabled by its environment variables; none is by default.
    """
    name = settings.generation_engine
    if not name:
        from app.services.generation_providers import router_if_configured

        return router_if_configured()
    load_engines()
    factory = ENGINE_FACTORIES.get(name)
    if factory is None:
        logger.error("GENERATION_ENGINE=%s names no registered engine; generation is off", name)
        return None
    return factory(settings)


def available_kinds(engine: GenerationEngine | None) -> list[str]:
    if engine is None:
        return []
    return sorted(engine.kinds())
