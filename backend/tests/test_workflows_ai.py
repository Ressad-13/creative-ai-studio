"""The AI generation node when an engine is configured (fake engine, tests only)."""

from __future__ import annotations

import pytest

from app.services import generation_engines
from app.services.generation_engines import GenerationEngineError, GenerationOutput
from app.services.storage import get_storage
from tests.conftest import make_settings
from tests.test_generation_support import FAKE_ENGINE, FakeEngine, add_media
from tests.test_media_support import image_bytes
from tests.test_workflows_support import URL, create_workflow, edge, node, run_workflow_jobs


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
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


def ai_graph(reference_id=None) -> dict:
    nodes = [
        node("t", "text", text="  a lighthouse at dusk "),
        node("g", "ai_generate"),
        node("o", "output"),
    ]
    edges = [
        edge("e1", "t", "g", source_port="text", target_port="prompt"),
        edge("e2", "g", "o"),
    ]
    if reference_id:
        nodes.append(node("in", "media_input", media_id=str(reference_id)))
        edges.append(edge("e3", "in", "g"))
    return {"nodes": nodes, "edges": edges}


def test_the_node_is_available_and_runs_the_configured_engine(
    api, headers, user, db_session, settings, engine, app
):
    types = {
        t["type"]: t for t in api.get(f"{URL}/node-types", headers=headers).json()["node_types"]
    }
    assert types["ai_generate"]["available"] is True
    reference = add_media(db_session, get_storage(settings), user.id, data=image_bytes((20, 10)))
    workflow = create_workflow(api, headers, ai_graph(reference.id))
    assert workflow["validation"]["valid"], workflow["validation"]
    run = api.post(f"{URL}/{workflow['id']}/runs", headers=headers).json()
    assert run_workflow_jobs(app.state.database, settings) == ["succeeded"]
    assert engine.tasks[0].prompt == "a lighthouse at dusk"
    assert engine.tasks[0].kind == "image"
    assert len(engine.input_bytes) == 1 and engine.input_bytes[0].startswith(b"\x89PNG")
    done = api.get(f"{URL}/runs/{run['id']}", headers=headers).json()
    generated = {n["node_id"]: n for n in done["nodes"]}["g"]
    assert (generated["width"], generated["height"]) == (32, 24)
    assert len(done["output_media_ids"]) == 1


def test_an_engine_error_fails_the_node(api, headers, settings, engine, app):
    def refuse(_task, _context):
        raise GenerationEngineError("content_refused", "The engine refused this prompt.")

    engine.behaviour = refuse
    workflow = create_workflow(api, headers, ai_graph())
    run = api.post(f"{URL}/{workflow['id']}/runs", headers=headers).json()
    assert run_workflow_jobs(app.state.database, settings) == ["failed"]
    done = api.get(f"{URL}/runs/{run['id']}", headers=headers).json()
    assert done["error"] == {
        "code": "content_refused",
        "message": "The engine refused this prompt.",
        "node_id": "g",
    }
    assert done["output_media_ids"] == []


def test_invalid_engine_output_is_refused(api, headers, settings, engine, app):
    engine.behaviour = lambda _t, _c: GenerationOutput(
        data=b"not an image", content_type="image/png"
    )
    workflow = create_workflow(api, headers, ai_graph())
    run = api.post(f"{URL}/{workflow['id']}/runs", headers=headers).json()
    assert run_workflow_jobs(app.state.database, settings) == ["failed"]
    done = api.get(f"{URL}/runs/{run['id']}", headers=headers).json()
    assert done["error"]["code"] == "invalid_engine_output"
