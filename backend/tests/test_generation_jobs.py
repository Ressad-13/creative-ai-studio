"""The generation.run job with a fake engine: success, failures and cancellation."""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy import func, select, update

from app.models.generation import Generation
from app.models.jobs import Job
from app.models.media import Media
from app.models.projects import Project
from app.services import generation_engines
from app.services import jobs as job_service
from app.services.generation_engines import GenerationEngineError, GenerationOutput
from app.services.jobs import JobCancelled
from app.services.previews import THUMBNAIL_JOB
from app.services.storage import get_storage
from tests.conftest import make_settings
from tests.test_generation_support import (
    FAKE_ENGINE,
    FakeEngine,
    add_media,
    run_generation_jobs,
)
from tests.test_media_support import image_bytes

URL = "/api/v1/generations"


@pytest.fixture
def engine(monkeypatch):
    fake = FakeEngine()
    monkeypatch.setitem(generation_engines.ENGINE_FACTORIES, FAKE_ENGINE, lambda _settings: fake)
    return fake


@pytest.fixture
def settings(database_url, tmp_path, engine):
    return make_settings(
        database_url=database_url,
        media_storage_path=tmp_path / "media",
        generation_engine=FAKE_ENGINE,
    )


@pytest.fixture
def storage(settings):
    return get_storage(settings)


@pytest.fixture
def database(app):
    return app.state.database


@pytest.fixture
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


def create(api, headers, **fields) -> dict:
    response = api.post(
        URL, json={"kind": "image", "prompt": "A red square", **fields}, headers=headers
    )
    assert response.status_code == 201, response.text
    return response.json()


def media_count(db_session) -> int:
    db_session.expire_all()
    return db_session.scalar(select(func.count()).select_from(Media))


def test_success_stores_the_output_as_a_new_media_of_the_owner(
    api, headers, engine, database, settings, storage, db_session, user
):
    project = Project(owner_id=user.id, name="P", kind="photo")
    db_session.add(project)
    db_session.commit()
    source = image_bytes((40, 30))
    reference = add_media(db_session, storage, user.id, data=source)
    created = create(
        api,
        headers,
        project_id=str(project.id),
        input_media_ids=[str(reference.id)],
        parameters={"steps": 20},
    )

    assert run_generation_jobs(database, settings) == ["succeeded"]

    # The engine got the validated request and could read the input file.
    (task,) = engine.tasks
    assert task.generation_id == uuid.UUID(created["id"])
    assert (task.kind, task.prompt, task.parameters) == ("image", "A red square", {"steps": 20})
    assert [item.media_id for item in task.inputs] == [reference.id]
    assert engine.input_bytes == [source]

    result = api.get(f"{URL}/{created['id']}", headers=headers).json()
    assert result["status"] == "succeeded"
    assert result["progress"] == 100
    assert result["error"] is None
    media_id = result["result_media_id"]
    media = api.get(f"/api/v1/media/{media_id}", headers=headers).json()
    assert media["content_type"] == "image/png"
    assert media["status"] == "processing"
    assert media["project_id"] == str(project.id)
    assert media["filename"].startswith("generation-") and media["filename"].endswith(".png")
    assert (media["width"], media["height"]) == (32, 24)
    record = db_session.get(Media, uuid.UUID(media_id))
    assert record.owner_id == user.id
    assert storage.size(record.storage_key) == record.size_bytes
    job = db_session.get(Job, uuid.UUID(result["job_id"]))
    assert job.result == {"generation_id": created["id"], "media_id": media_id}

    # The usual media job verifies the checksum and makes the thumbnail.
    with database.sessions() as db:
        thumbnail_job = job_service.claim_next(db, "w1", types=[THUMBNAIL_JOB])
    assert thumbnail_job.resource_id == uuid.UUID(media_id)
    assert job_service.run_job(database, settings, thumbnail_job, "w1") == "succeeded"
    media = api.get(f"/api/v1/media/{media_id}", headers=headers).json()
    assert media["status"] == "ready" and media["thumbnail_available"] is True


def failing(error: Exception):
    def behaviour(task, context):
        raise error

    return behaviour


@pytest.mark.parametrize(
    ("behaviour", "code"),
    [
        (failing(GenerationEngineError("model_refused", "The model refused.")), "model_refused"),
        (
            lambda task, context: GenerationOutput(data=b"not a png", content_type="image/png"),
            "invalid_engine_output",
        ),
        (
            lambda task, context: GenerationOutput(data=image_bytes(), content_type="video/mp4"),
            "invalid_engine_output",
        ),
        (
            lambda task, context: GenerationOutput(data=b"", content_type="image/png"),
            "invalid_engine_output",
        ),
        (lambda task, context: None, "invalid_engine_output"),
    ],
)
def test_failures_store_nothing_and_are_reported(
    api, headers, engine, database, settings, storage, db_session, user, behaviour, code
):
    engine.behaviour = behaviour
    created = create(api, headers)
    assert run_generation_jobs(database, settings) == ["failed"]
    result = api.get(f"{URL}/{created['id']}", headers=headers).json()
    assert result["status"] == "failed"
    assert result["error"]["code"] == code
    assert result["result_media_id"] is None
    assert media_count(db_session) == 0
    assert not storage.exists(f"media/{user.id.hex}") and not list(
        (settings.media_storage_path).glob("**/original")
    )


def test_retryable_engine_errors_are_retried_once(
    api, headers, engine, database, settings, db_session
):
    engine.behaviour = failing(GenerationEngineError("busy", "Busy.", retryable=True))
    created = create(api, headers)
    assert run_generation_jobs(database, settings) == ["queued"]
    db_session.execute(update(Job).values(run_after=Job.created_at))
    db_session.commit()
    assert run_generation_jobs(database, settings) == ["failed"]
    result = api.get(f"{URL}/{created['id']}", headers=headers).json()
    assert result["error"]["code"] == "busy"
    assert len(engine.tasks) == 2


def test_cancel_while_running_stops_at_the_next_checkpoint(
    api, headers, engine, database, settings, db_session
):
    created = create(api, headers)
    events = []

    def behaviour(task, context):
        # The owner cancels while the engine works; its next checkpoint stops it.
        response = api.post(f"{URL}/{created['id']}/cancel", headers=headers)
        events.append(response.json()["status"])
        try:
            context.progress(80)
        except JobCancelled:
            events.append("stopped")
            raise
        return GenerationOutput(data=image_bytes(), content_type="image/png")

    engine.behaviour = behaviour
    assert run_generation_jobs(database, settings) == ["cancelled"]
    assert events == ["cancelled", "stopped"]
    result = api.get(f"{URL}/{created['id']}", headers=headers).json()
    assert result["status"] == "cancelled"
    assert result["result_media_id"] is None
    assert media_count(db_session) == 0


def test_cancelled_before_storing_writes_nothing(
    api, headers, engine, database, settings, db_session
):
    created = create(api, headers)

    def behaviour(task, context):
        api.post(f"{URL}/{created['id']}/cancel", headers=headers)
        # An engine that ignores cancellation still gets nothing stored.
        return GenerationOutput(data=image_bytes(), content_type="image/png")

    engine.behaviour = behaviour
    assert run_generation_jobs(database, settings) == ["cancelled"]
    assert media_count(db_session) == 0
    assert not list(settings.media_storage_path.glob("**/original"))


def test_finished_generation_cannot_be_cancelled(api, headers, engine, database, settings):
    created = create(api, headers)
    run_generation_jobs(database, settings)
    response = api.post(f"{URL}/{created['id']}/cancel", headers=headers)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "generation_not_cancellable"


def test_engine_removed_after_acceptance_fails_the_job(api, headers, engine, database, settings):
    created = create(api, headers)
    without = settings.model_copy(update={"generation_engine": None})
    assert run_generation_jobs(database, without) == ["failed"]
    result = api.get(f"{URL}/{created['id']}", headers=headers).json()
    assert result["error"] == {
        "code": "generation_engine_unavailable",
        "message": "Aucun moteur de génération n'est configuré sur ce serveur.",
    }
    assert engine.tasks == []


def test_input_deleted_before_running_fails_the_job(
    api, headers, engine, database, settings, storage, db_session, user
):
    reference = add_media(db_session, storage, user.id)
    created = create(api, headers, input_media_ids=[str(reference.id)])
    assert api.delete(f"/api/v1/media/{reference.id}", headers=headers).status_code == 204
    assert run_generation_jobs(database, settings) == ["failed"]
    result = api.get(f"{URL}/{created['id']}", headers=headers).json()
    assert result["error"]["code"] == "input_media_unavailable"
    assert engine.tasks == []


def test_deleting_the_result_media_keeps_the_generation(
    api, headers, engine, database, settings, db_session
):
    created = create(api, headers)
    run_generation_jobs(database, settings)
    media_id = api.get(f"{URL}/{created['id']}", headers=headers).json()["result_media_id"]
    assert api.delete(f"/api/v1/media/{media_id}", headers=headers).status_code == 204
    result = api.get(f"{URL}/{created['id']}", headers=headers).json()
    assert result["status"] == "succeeded" and result["result_media_id"] is None
    db_session.expire_all()
    assert db_session.get(Generation, uuid.UUID(created["id"])) is not None
