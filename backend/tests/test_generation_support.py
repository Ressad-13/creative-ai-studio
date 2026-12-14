"""Helpers of the generation tests (no tests here).

``FakeEngine`` exists only in the tests: it exercises the success, failure and
cancellation paths of ``generation.run``. The application registers no engine.
"""

from __future__ import annotations

import hashlib
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field

from sqlalchemy.orm import Session

from app.core.database import Database
from app.models.generation import Generation
from app.models.media import Media
from app.services import jobs as job_service
from app.services import media as media_service
from app.services.generation import GENERATION_JOB
from app.services.generation_engines import (
    EngineContext,
    GenerationOutput,
    GenerationTask,
)
from tests.test_media_support import image_bytes

FAKE_ENGINE = "fake-test-engine"


@dataclass
class FakeEngine:
    """Test double: returns a small PNG, or whatever ``behaviour`` decides."""

    name: str = FAKE_ENGINE
    supported: frozenset[str] = frozenset({"image"})
    behaviour: Callable[[GenerationTask, EngineContext], GenerationOutput] | None = None
    tasks: list[GenerationTask] = field(default_factory=list)
    input_bytes: list[bytes] = field(default_factory=list)

    def kinds(self) -> frozenset[str]:
        return self.supported

    def generate(self, task: GenerationTask, context: EngineContext) -> GenerationOutput:
        self.tasks.append(task)
        for item in task.inputs:
            with item.open() as handle:
                self.input_bytes.append(handle.read())
        context.progress(50)
        if self.behaviour is not None:
            return self.behaviour(task, context)
        return GenerationOutput(
            data=image_bytes((32, 24)), content_type="image/png", width=32, height=24
        )


def add_media(
    db: Session,
    storage,
    owner_id: uuid.UUID,
    *,
    content_type: str = "image/png",
    status: str = "ready",
    data: bytes | None = None,
) -> Media:
    """A media of ``owner_id`` (its file stored when ``data`` is given)."""
    data = data if data is not None else image_bytes()
    media_id = uuid.uuid4()
    media = Media(
        id=media_id,
        owner_id=owner_id,
        filename="input.png",
        content_type=content_type,
        size_bytes=len(data),
        checksum_sha256=hashlib.sha256(data).hexdigest(),
        status=status,
        received_bytes=len(data),
        storage_key=media_service.storage_key(owner_id, media_id),
    )
    db.add(media)
    db.commit()
    if storage is not None:
        storage.put(media.storage_key, data)
    return media


def insert_generation(database: Database, owner_id: uuid.UUID) -> uuid.UUID:
    """A generation row with its queued job, written directly (no engine needed).

    For tests that need an existing generation on a server without engine, such as
    the authorization matrix (tests/test_security_authorization.py).
    """
    with database.sessions() as db:
        generation_id = uuid.uuid4()
        job = job_service.enqueue(
            db,
            owner_id=owner_id,
            type=GENERATION_JOB,
            payload={"generation_id": str(generation_id)},
            resource_id=generation_id,
        )
        db.add(
            Generation(
                id=generation_id,
                owner_id=owner_id,
                kind="image",
                prompt="test prompt",
                parameters={},
                input_media_ids=[],
                engine=FAKE_ENGINE,
                job_id=job.id,
            )
        )
        db.commit()
        return generation_id


def run_generation_jobs(database: Database, settings, worker: str = "w1") -> list[str]:
    """Claim and run every due generation job; returns their resulting statuses."""
    statuses = []
    while True:
        with database.sessions() as db:
            job = job_service.claim_next(db, worker, types=[GENERATION_JOB])
        if job is None:
            return statuses
        statuses.append(job_service.run_job(database, settings, job, worker))


def insert_generation_studio_resources(
    api, headers, database: Database, owner_id: uuid.UUID
) -> dict[str, str]:
    """A preset, and a conversation with a proposed action written directly (no LLM needed).

    For the authorization matrix (tests/test_security_authorization.py).
    """
    from app.models.generation_assistant import AssistantConversation, AssistantMessage

    preset = api.post(
        "/api/v1/generation-presets", json={"name": "P", "prompt": "x"}, headers=headers
    )
    assert preset.status_code == 201, preset.text
    action_id = str(uuid.uuid4())
    with database.sessions() as db:
        conversation = AssistantConversation(owner_id=owner_id, title="T", agent="director")
        db.add(conversation)
        db.flush()
        db.add(
            AssistantMessage(
                conversation_id=conversation.id,
                owner_id=owner_id,
                role="assistant",
                content="Plan",
                actions=[
                    {
                        "id": action_id,
                        "tool": "open_studio",
                        "arguments": {"studio": "photo-studio"},
                        "summary": "Open Photo Studio",
                        "status": "proposed",
                        "result": None,
                        "error": None,
                    }
                ],
            )
        )
        db.commit()
        conversation_id = str(conversation.id)
    return {
        "preset_id": preset.json()["id"],
        "conversation_id": conversation_id,
        "action_id": action_id,
    }
