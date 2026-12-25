"""Execution of workflow runs on real images: results, failures, resumption,
cancellation and the automation on media import."""

from __future__ import annotations

import hashlib
import io
import uuid

import pytest
from PIL import Image
from sqlalchemy import func, select

from app.models.jobs import Job
from app.models.media import Media
from app.models.workflows import WorkflowRun
from app.services import jobs as job_service
from app.services import workflows_images
from app.services.previews import THUMBNAIL_JOB
from app.services.storage import get_storage
from app.services.workflows_engine import run_storage_prefix
from tests.test_generation_support import add_media
from tests.test_media_support import image_bytes
from tests.test_workflows_support import (
    URL,
    create_workflow,
    edge,
    node,
    pipeline,
    run_thumbnail_jobs,
    run_workflow_jobs,
    start_run,
)


@pytest.fixture
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


@pytest.fixture
def storage(settings):
    return get_storage(settings)


@pytest.fixture
def database(app):
    return app.state.database


def get_run(api, headers, run_id: str) -> dict:
    response = api.get(f"{URL}/runs/{run_id}", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def stored_image(db_session, storage, media_id: str) -> tuple[Media, Image.Image, bytes]:
    db_session.expire_all()
    media = db_session.get(Media, uuid.UUID(media_id))
    with storage.open(media.storage_key) as handle:
        data = handle.read()
    image = Image.open(io.BytesIO(data))
    image.load()
    return media, image, data


def media_count(db_session) -> int:
    db_session.expire_all()
    return db_session.scalar(select(func.count()).select_from(Media))


def run_files(storage, owner_id, run_id: str) -> list[str]:
    return [o.key for o in storage.list_objects(run_storage_prefix(owner_id, uuid.UUID(run_id)))]


def test_a_chain_of_real_operations_saves_a_new_media(
    api, headers, user, db_session, storage, database, settings
):
    original = image_bytes((64, 48), color=(200, 30, 30))
    source = add_media(db_session, storage, user.id, data=original)
    graph = pipeline(
        source.id,
        node("r", "resize", width=32),
        node("rot", "rotate", angle=90),
        node("c", "convert", format="jpeg", quality=80),
    )
    workflow = create_workflow(api, headers, graph)
    run = start_run(api, headers, workflow["id"])

    assert run_workflow_jobs(database, settings) == ["succeeded"]
    run = get_run(api, headers, run["id"])
    assert run["status"] == "succeeded"
    assert run["progress"] == 100
    assert run["error"] is None
    assert [(n["node_id"], n["status"]) for n in run["nodes"]] == [
        ("in", "succeeded"),
        ("r", "succeeded"),
        ("rot", "succeeded"),
        ("c", "succeeded"),
        ("out", "succeeded"),
    ]
    by_id = {n["node_id"]: n for n in run["nodes"]}
    assert (by_id["r"]["width"], by_id["r"]["height"]) == (32, 24)
    assert (by_id["rot"]["width"], by_id["rot"]["height"]) == (24, 32)
    assert by_id["c"]["format"] == "jpeg"
    assert len(run["output_media_ids"]) == 1
    assert any("enregistrée dans la bibliothèque" in log["message"] for log in run["logs"])
    assert run["logs"][-1]["message"].startswith("Exécution réussie")

    media, image, data = stored_image(db_session, storage, run["output_media_ids"][0])
    assert media.content_type == "image/jpeg"
    assert media.filename == "Test flow-out.jpg"
    assert media.status == "processing"
    assert media.checksum_sha256 == hashlib.sha256(data).hexdigest()
    assert image.format == "JPEG"
    assert image.size == (24, 32)
    red, green, blue = image.convert("RGB").getpixel((12, 16))
    assert red > 150 and green < 80 and blue < 80

    # The original is untouched; the intermediate images are gone.
    with storage.open(source.storage_key) as handle:
        assert handle.read() == original
    assert run_files(storage, user.id, run["id"]) == []

    # The new media goes through the usual media job, like an import.
    assert run_thumbnail_jobs(database, settings) == ["succeeded"]
    db_session.expire_all()
    assert db_session.get(Media, media.id).status == "ready"


def test_adjust_watermark_and_crop_change_the_pixels(
    api, headers, user, db_session, storage, database, settings
):
    source = add_media(
        db_session, storage, user.id, data=image_bytes((200, 100), color=(100, 100, 100))
    )
    graph = {
        "nodes": [
            node("in", "media_input", media_id=str(source.id)),
            node("dark", "adjust", brightness=0),
            node("crop", "crop", left=10, top=10, width=150, height=80),
            node("w", "watermark", position="center", opacity=100, size=30, color="white"),
            node("t", "text", text="SAMPLE"),
            node("png", "convert", format="png"),
            node("out", "output", filename="marked"),
        ],
        "edges": [
            edge("e1", "in", "dark"),
            edge("e2", "dark", "crop"),
            edge("e3", "crop", "w"),
            edge("e4", "t", "w", source_port="text", target_port="text"),
            edge("e5", "w", "png"),
            edge("e6", "png", "out"),
        ],
    }
    workflow = create_workflow(api, headers, graph)
    assert workflow["validation"]["valid"], workflow["validation"]
    run = start_run(api, headers, workflow["id"])
    assert run_workflow_jobs(database, settings) == ["succeeded"]
    run = get_run(api, headers, run["id"])
    by_id = {n["node_id"]: n for n in run["nodes"]}
    assert by_id["t"]["text_length"] == 6
    media, image, _ = stored_image(db_session, storage, run["output_media_ids"][0])
    assert media.filename == "marked.png"
    assert image.size == (150, 80)
    pixels = image.convert("RGB")
    assert pixels.getpixel((2, 2)) == (0, 0, 0)  # brightness 0: black
    whites = sum(1 for p in pixels.get_flattened_data() if p == (255, 255, 255))
    assert whites > 50  # the white text was drawn


def test_a_failed_node_fails_the_run_with_its_error(
    api, headers, user, db_session, storage, database, settings
):
    source = add_media(db_session, storage, user.id, data=image_bytes((64, 48)))
    graph = pipeline(
        source.id, node("r", "resize", width=32), node("c", "crop", width=100, height=10)
    )
    workflow = create_workflow(api, headers, graph)
    run = start_run(api, headers, workflow["id"])
    assert run_workflow_jobs(database, settings) == ["failed"]
    run = get_run(api, headers, run["id"])
    assert run["status"] == "failed"
    assert run["error"]["code"] == "crop_out_of_bounds"
    assert run["error"]["node_id"] == "c"
    assert [n["status"] for n in run["nodes"]] == ["succeeded", "succeeded", "failed", "pending"]
    failed = run["nodes"][2]
    assert failed["error"]["code"] == "crop_out_of_bounds"
    assert "32 × 24" in failed["error"]["message"]
    assert any(log["level"] == "error" for log in run["logs"])
    assert run["output_media_ids"] == []
    # Intermediate images are kept for a resumption.
    assert len(run_files(storage, user.id, run["id"])) == 2


def test_resume_restarts_from_the_failed_node_without_redoing_the_others(
    api, headers, user, db_session, storage, database, settings, monkeypatch
):
    source = add_media(db_session, storage, user.id, data=image_bytes((64, 48)))
    graph = {
        "nodes": [
            node("in", "media_input", media_id=str(source.id)),
            node("r", "resize", width=32),
            node("first", "output"),
            node("rot", "rotate", angle=180),
            node("second", "output"),
        ],
        "edges": [
            edge("e1", "in", "r"),
            edge("e2", "r", "first"),
            edge("e3", "r", "rot"),
            edge("e4", "rot", "second"),
        ],
    }
    workflow = create_workflow(api, headers, graph)
    run = start_run(api, headers, workflow["id"])

    calls = {"resize": 0, "rotate": 0}
    real_resize, real_rotate = workflows_images.resize, workflows_images.rotate

    def counting_resize(*args, **kwargs):
        calls["resize"] += 1
        return real_resize(*args, **kwargs)

    def flaky_rotate(*args, **kwargs):
        calls["rotate"] += 1
        if calls["rotate"] == 1:
            raise OSError("disk hiccup")
        return real_rotate(*args, **kwargs)

    monkeypatch.setattr(workflows_images, "resize", counting_resize)
    monkeypatch.setattr(workflows_images, "rotate", flaky_rotate)

    assert run_workflow_jobs(database, settings) == ["failed"]
    failed = get_run(api, headers, run["id"])
    assert failed["error"] == {
        "code": "internal_error",
        "message": "L'étape a échoué de façon inattendue.",
        "node_id": "rot",
    }
    statuses = {n["node_id"]: n["status"] for n in failed["nodes"]}
    assert statuses == {
        "in": "succeeded",
        "r": "succeeded",
        "first": "succeeded",
        "rot": "failed",
        "second": "pending",
    }
    assert len(failed["output_media_ids"]) == 1
    count_after_failure = media_count(db_session)

    response = api.post(f"{URL}/runs/{run['id']}/resume", headers=headers)
    assert response.status_code == 200, response.text
    resumed = response.json()
    assert resumed["status"] == "queued"
    assert resumed["attempt"] == 2
    assert resumed["error"] is None
    assert resumed["job_id"] != failed["job_id"]
    assert {n["node_id"]: n["status"] for n in resumed["nodes"]}["rot"] == "pending"

    assert run_workflow_jobs(database, settings) == ["succeeded"]
    done = get_run(api, headers, run["id"])
    assert done["status"] == "succeeded"
    assert all(n["status"] == "succeeded" for n in done["nodes"])
    assert calls == {"resize": 1, "rotate": 2}
    # The first output was not saved twice.
    assert len(done["output_media_ids"]) == 2
    assert media_count(db_session) == count_after_failure + 1
    assert "Exécution reprise (tentative 2)." in [log["message"] for log in done["logs"]]

    again = api.post(f"{URL}/runs/{run['id']}/resume", headers=headers)
    assert (again.status_code, again.json()["error"]["code"]) == (409, "run_not_resumable")


def test_resume_reruns_a_node_whose_intermediate_image_vanished(
    api, headers, user, db_session, storage, database, settings
):
    source = add_media(db_session, storage, user.id, data=image_bytes((64, 48)))
    graph = pipeline(
        source.id, node("r", "resize", width=32), node("c", "crop", width=100, height=10)
    )
    workflow = create_workflow(api, headers, graph)
    run = start_run(api, headers, workflow["id"])
    assert run_workflow_jobs(database, settings) == ["failed"]
    storage.delete_prefix(run_storage_prefix(user.id, uuid.UUID(run["id"])))
    api.post(f"{URL}/runs/{run['id']}/resume", headers=headers)
    assert run_workflow_jobs(database, settings) == ["failed"]  # the crop is still too large
    run = get_run(api, headers, run["id"])
    assert run["error"]["node_id"] == "c"
    assert run["attempt"] == 2


def test_cancel_a_queued_run_then_resume_it(
    api, headers, user, db_session, storage, database, settings
):
    source = add_media(db_session, storage, user.id)
    workflow = create_workflow(api, headers, pipeline(source.id, node("r", "rotate")))
    run = start_run(api, headers, workflow["id"])
    response = api.post(f"{URL}/runs/{run['id']}/cancel", headers=headers)
    assert response.status_code == 200, response.text
    cancelled = response.json()
    assert cancelled["status"] == "cancelled"
    assert cancelled["finished_at"] is not None
    db_session.expire_all()
    assert db_session.get(Job, uuid.UUID(run["job_id"])).status == "cancelled"
    assert run_workflow_jobs(database, settings) == []

    again = api.post(f"{URL}/runs/{run['id']}/cancel", headers=headers)
    assert (again.status_code, again.json()["error"]["code"]) == (409, "run_not_cancellable")

    assert api.post(f"{URL}/runs/{run['id']}/resume", headers=headers).status_code == 200
    assert run_workflow_jobs(database, settings) == ["succeeded"]
    assert get_run(api, headers, run["id"])["status"] == "succeeded"


def test_cancel_during_a_run_stops_before_the_next_node(
    api, headers, user, db_session, storage, database, settings, monkeypatch
):
    source = add_media(db_session, storage, user.id)
    workflow = create_workflow(
        api, headers, pipeline(source.id, node("r", "resize", width=10), node("rot", "rotate"))
    )
    run = start_run(api, headers, workflow["id"])
    real_resize = workflows_images.resize

    def resize_then_cancel(*args, **kwargs):
        result = real_resize(*args, **kwargs)
        with database.sessions() as db:
            job = db.get(Job, uuid.UUID(run["job_id"]))
            job_service.cancel(db, job)
            db.commit()
        return result

    monkeypatch.setattr(workflows_images, "resize", resize_then_cancel)
    count = media_count(db_session)
    assert run_workflow_jobs(database, settings) == ["cancelled"]
    run = get_run(api, headers, run["id"])
    assert run["status"] == "cancelled"
    statuses = {n["node_id"]: n["status"] for n in run["nodes"]}
    assert statuses["rot"] == "pending"
    assert statuses["out"] == "pending"
    assert statuses["r"] in ("succeeded", "cancelled")
    assert media_count(db_session) == count
    assert "Exécution annulée." in [log["message"] for log in run["logs"]]


def test_an_input_media_deleted_before_the_run_fails_its_node(
    api, headers, user, db_session, storage, database, settings
):
    source = add_media(db_session, storage, user.id)
    workflow = create_workflow(api, headers, pipeline(source.id, node("r", "rotate")))
    run = start_run(api, headers, workflow["id"])
    db_session.delete(db_session.get(Media, source.id))
    db_session.commit()
    assert run_workflow_jobs(database, settings) == ["failed"]
    run = get_run(api, headers, run["id"])
    assert run["error"] == {
        "code": "media_not_found",
        "message": "L'image n'est plus dans ta bibliothèque.",
        "node_id": "in",
    }


def test_delete_run_and_workflow_keep_the_saved_media(
    api, headers, user, db_session, storage, database, settings
):
    source = add_media(db_session, storage, user.id)
    workflow = create_workflow(api, headers, pipeline(source.id, node("r", "rotate")))
    run = start_run(api, headers, workflow["id"])
    active = api.delete(f"{URL}/runs/{run['id']}", headers=headers)
    assert (active.status_code, active.json()["error"]["code"]) == (409, "run_active")
    run_workflow_jobs(database, settings)
    output = get_run(api, headers, run["id"])["output_media_ids"][0]
    assert api.delete(f"{URL}/runs/{run['id']}", headers=headers).status_code == 204
    assert api.get(f"{URL}/runs/{run['id']}", headers=headers).status_code == 404

    second = start_run(api, headers, workflow["id"])
    assert api.delete(f"{URL}/{workflow['id']}", headers=headers).status_code == 204
    db_session.expire_all()
    assert db_session.get(WorkflowRun, uuid.UUID(second["id"])) is None
    assert db_session.get(Job, uuid.UUID(second["job_id"])).status == "cancelled"
    assert db_session.get(Media, uuid.UUID(output)) is not None


# --- Automation on media import -------------------------------------------------------


def import_media(db_session, storage, owner_id, *, content_type="image/png", data=None) -> Media:
    """A media whose upload completed: processing, with its processing job queued."""
    media = add_media(
        db_session, storage, owner_id, content_type=content_type, status="processing", data=data
    )
    job_service.enqueue(
        db_session,
        owner_id=owner_id,
        type=THUMBNAIL_JOB,
        payload={"media_id": str(media.id)},
        resource_id=media.id,
    )
    db_session.commit()
    return media


def test_an_import_automation_runs_on_each_imported_image(
    api, headers, user, db_session, storage, database, settings, user_factory
):
    automation = create_workflow(
        api, headers, pipeline(None, node("r", "resize", width=16)), trigger="media_import"
    )
    create_workflow(api, headers, pipeline(None, node("r", "resize", width=8)))  # manual
    other_user = user_factory()

    imported = import_media(db_session, storage, user.id, data=image_bytes((64, 48)))
    import_media(db_session, storage, other_user.id)
    assert run_thumbnail_jobs(database, settings) == ["succeeded", "succeeded"]

    runs = api.get(f"{URL}/runs", headers=headers).json()["items"]
    assert len(runs) == 1
    run = runs[0]
    assert run["workflow_id"] == automation["id"]
    assert run["trigger"] == "media_import"
    assert run["input_media_id"] == str(imported.id)
    assert run["status"] == "queued"

    assert run_workflow_jobs(database, settings) == ["succeeded"]
    run = get_run(api, headers, run["id"])
    assert run["logs"][0]["message"] == "Exécution en attente (à l'import d'une image)."
    _, image, _ = stored_image(db_session, storage, run["output_media_ids"][0])
    assert image.size == (16, 12)

    # The saved output goes through the media job too, without triggering again.
    assert run_thumbnail_jobs(database, settings) == ["succeeded"]
    assert len(api.get(f"{URL}/runs", headers=headers).json()["items"]) == 1
    assert run_workflow_jobs(database, settings) == []


def test_imports_the_server_cannot_decode_trigger_nothing(
    api, headers, user, db_session, storage, database, settings
):
    create_workflow(api, headers, pipeline(None, node("r", "rotate")), trigger="media_import")
    import_media(db_session, storage, user.id, content_type="audio/mpeg", data=b"ID3" + b"\0" * 64)
    assert run_thumbnail_jobs(database, settings) == ["succeeded"]
    assert api.get(f"{URL}/runs", headers=headers).json()["items"] == []


def test_an_invalid_automation_is_skipped_and_the_import_still_completes(
    api, headers, user, db_session, storage, database, settings
):
    graph = pipeline(None, node("c", "crop"))  # crop without its required size
    create_workflow(api, headers, graph, trigger="media_import")
    media = import_media(db_session, storage, user.id)
    assert run_thumbnail_jobs(database, settings) == ["succeeded"]
    db_session.expire_all()
    assert db_session.get(Media, media.id).status == "ready"
    assert api.get(f"{URL}/runs", headers=headers).json()["items"] == []
