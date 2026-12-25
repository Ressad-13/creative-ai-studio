"""Workflow Studio API: CRUD per user, validation report, node types, run refusals."""

from __future__ import annotations

import uuid

import pytest

from app.api.router import discover_route_modules
from app.api.routes import workflows as workflow_routes
from app.services.storage import get_storage
from tests.test_generation_support import add_media
from tests.test_workflows_support import URL, create_workflow, edge, node, pipeline


@pytest.fixture
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


@pytest.fixture
def storage(settings):
    return get_storage(settings)


def test_router_is_discovered_under_its_prefix():
    assert workflow_routes in discover_route_modules()
    assert workflow_routes.router.prefix == "/api/v1/workflows"


def test_authentication_is_required(api):
    assert api.get(URL).status_code == 401
    assert api.get(f"{URL}/node-types").status_code == 401


def test_node_types_say_the_ai_node_is_unavailable_without_an_engine(api, headers):
    response = api.get(f"{URL}/node-types", headers=headers)
    assert response.status_code == 200
    types = {item["type"]: item for item in response.json()["node_types"]}
    assert {"media_input", "resize", "crop", "rotate", "convert", "adjust", "watermark"} <= set(
        types
    )
    assert types["ai_generate"]["available"] is False
    assert types["resize"]["inputs"] == [
        {"name": "image", "type": "image", "label": "Image", "required": True}
    ]
    assert types["convert"]["params"][0]["options"] == ["jpeg", "png", "webp"]


def test_create_read_update_delete(api, headers):
    graph = pipeline(None, node("r", "resize", width=10))
    created = create_workflow(api, headers, graph, description="Small copies")
    assert created["version"] == 1
    assert created["validation"]["valid"] is True
    assert created["validation"]["order"] == ["in", "r", "out"]
    assert created["graph"]["nodes"][1]["params"] == {"width": 10}
    workflow_id = created["id"]

    assert [w["id"] for w in api.get(URL, headers=headers).json()["items"]] == [workflow_id]
    assert api.get(f"{URL}/{workflow_id}", headers=headers).json()["name"] == "Test flow"

    response = api.patch(
        f"{URL}/{workflow_id}", json={"version": 1, "name": "Renamed"}, headers=headers
    )
    assert response.status_code == 200, response.text
    assert response.json()["version"] == 2
    assert response.json()["graph"] == created["graph"]

    stale = api.patch(f"{URL}/{workflow_id}", json={"version": 1, "name": "X"}, headers=headers)
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "version_conflict"

    assert api.delete(f"{URL}/{workflow_id}", headers=headers).status_code == 204
    assert api.get(f"{URL}/{workflow_id}", headers=headers).status_code == 404


def test_invalid_graphs_are_saved_with_their_issues(api, headers):
    graph = {
        "nodes": [node("a", "rotate"), node("b", "text", text="hi"), node("o", "output")],
        "edges": [edge("e1", "b", "o", source_port="text")],
    }
    created = create_workflow(api, headers, graph)
    validation = created["validation"]
    assert validation["valid"] is False
    found = {(i["code"], i["node_id"]) for i in validation["issues"]}
    assert ("incompatible_ports", "o") in found
    assert ("missing_input", "a") in found


def test_malformed_graphs_are_refused(api, headers):
    bad_id = {"nodes": [node("Bad Id", "rotate")], "edges": []}
    response = api.post(URL, json={"name": "x", "graph": bad_id}, headers=headers)
    assert response.status_code == 422
    too_many = {"nodes": [node(f"n{i}", "rotate") for i in range(51)], "edges": []}
    assert api.post(URL, json={"name": "x", "graph": too_many}, headers=headers).status_code == 422
    assert api.post(URL, json={"name": "  "}, headers=headers).status_code == 422


def test_workflows_are_private(api, headers, user_factory, auth_headers):
    created = create_workflow(api, headers, pipeline())
    other = auth_headers(user_factory())
    assert api.get(f"{URL}/{created['id']}", headers=other).status_code == 404
    assert api.patch(f"{URL}/{created['id']}", json={"name": "x"}, headers=other).status_code == 404
    assert api.delete(f"{URL}/{created['id']}", headers=other).status_code == 404
    assert api.post(f"{URL}/{created['id']}/runs", headers=other).status_code == 404
    assert api.get(URL, headers=other).json()["items"] == []


def test_a_run_is_refused_while_the_graph_is_invalid(api, headers):
    created = create_workflow(api, headers, {"nodes": [node("a", "rotate")], "edges": []})
    response = api.post(f"{URL}/{created['id']}/runs", headers=headers)
    assert response.status_code == 422
    body = response.json()["error"]
    assert body["code"] == "workflow_invalid"
    assert {issue["code"] for issue in body["issues"]} >= {"missing_input", "no_output"}


def test_a_graph_with_the_ai_node_cannot_run_without_an_engine(api, headers):
    graph = {
        "nodes": [
            node("t", "text", text="a lighthouse"),
            node("g", "ai_generate"),
            node("o", "output"),
        ],
        "edges": [
            edge("e1", "t", "g", source_port="text", target_port="prompt"),
            edge("e2", "g", "o"),
        ],
    }
    created = create_workflow(api, headers, graph)
    assert [i["code"] for i in created["validation"]["issues"]] == ["node_unavailable"]
    response = api.post(f"{URL}/{created['id']}/runs", headers=headers)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "workflow_invalid"


def test_run_inputs_are_checked(api, headers, user, db_session, storage, user_factory):
    created = create_workflow(api, headers, pipeline())
    run_url = f"{URL}/{created['id']}/runs"
    response = api.post(run_url, headers=headers)
    assert response.json()["error"]["code"] == "run_input_required"

    missing = api.post(run_url, json={"input_media_id": str(uuid.uuid4())}, headers=headers)
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "media_not_found")

    other = add_media(db_session, storage, user_factory().id)
    foreign = api.post(run_url, json={"input_media_id": str(other.id)}, headers=headers)
    assert foreign.status_code == 404

    processing = add_media(db_session, storage, user.id, status="processing")
    response = api.post(run_url, json={"input_media_id": str(processing.id)}, headers=headers)
    assert (response.status_code, response.json()["error"]["code"]) == (409, "media_not_ready")

    heic = add_media(db_session, storage, user.id, content_type="image/heic", data=b"x" * 32)
    response = api.post(run_url, json={"input_media_id": str(heic.id)}, headers=headers)
    assert (response.status_code, response.json()["error"]["code"]) == (422, "unsupported_input")

    ready = add_media(db_session, storage, user.id)
    response = api.post(run_url, json={"input_media_id": str(ready.id)}, headers=headers)
    assert response.status_code == 201, response.text
    run = response.json()
    assert run["status"] == "queued"
    assert run["trigger"] == "manual"
    assert [n["status"] for n in run["nodes"]] == ["pending", "pending"]
    assert run["logs"][0]["message"] == "Exécution en attente."


def test_import_automations_are_limited(api, headers):
    graph = pipeline()
    for _ in range(10):
        create_workflow(api, headers, graph, trigger="media_import")
    response = api.post(
        URL, json={"name": "x", "graph": graph, "trigger": "media_import"}, headers=headers
    )
    assert (response.status_code, response.json()["error"]["code"]) == (409, "too_many_automations")


def test_project_must_be_the_users(api, headers):
    response = api.post(URL, json={"name": "x", "project_id": str(uuid.uuid4())}, headers=headers)
    assert (response.status_code, response.json()["error"]["code"]) == (404, "project_not_found")


def test_runs_of_other_users_are_hidden(
    api, headers, user, db_session, storage, user_factory, auth_headers
):
    media = add_media(db_session, storage, user.id)
    created = create_workflow(api, headers, pipeline(media.id))
    run = api.post(f"{URL}/{created['id']}/runs", headers=headers).json()
    other = auth_headers(user_factory())
    assert api.get(f"{URL}/runs/{run['id']}", headers=other).status_code == 404
    assert api.post(f"{URL}/runs/{run['id']}/cancel", headers=other).status_code == 404
    assert api.post(f"{URL}/runs/{run['id']}/resume", headers=other).status_code == 404
    assert api.delete(f"{URL}/runs/{run['id']}", headers=other).status_code == 404
    assert api.get(f"{URL}/runs", headers=other).json()["items"] == []
    assert [r["id"] for r in api.get(f"{URL}/runs", headers=headers).json()["items"]] == [run["id"]]
    listed = api.get(f"{URL}/{created['id']}/runs", headers=headers).json()["items"]
    assert [r["id"] for r in listed] == [run["id"]]
