"""AI Creative Director API: not configured by default; with a fake local Ollama server."""

from __future__ import annotations

import pytest
from sqlalchemy import func, select

from app.models.generation_assistant import AssistantConversation, AssistantMessage
from app.models.projects import Project
from app.services import generation_providers
from tests.conftest import make_settings
from tests.test_generation_fakes import (
    a1111_routes,
    closed_port_url,
    configure,
    ollama_routes,
    serve,
)

URL = "/api/v1/assistant"


@pytest.fixture(autouse=True)
def _reset_providers():
    configure()
    yield
    generation_providers.configure_provider_settings(None)


@pytest.fixture
def settings(database_url, tmp_path):
    return make_settings(database_url=database_url, media_storage_path=tmp_path / "media")


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


def tool_reply(*calls: tuple[str, dict]) -> dict:
    return {
        "role": "assistant",
        "content": "Here is a plan.",
        "tool_calls": [{"function": {"name": name, "arguments": args}} for name, args in calls],
    }


def count(db_session, model) -> int:
    db_session.expire_all()
    return db_session.scalar(select(func.count()).select_from(model))


def test_not_configured_by_default(api, headers, db_session) -> None:
    status = api.get(f"{URL}/status", headers=headers).json()
    assert status["configured"] is False
    assert status["providers"] == []
    assert "pas configuré" in status["message"]
    assert {a["id"] for a in status["agents"]} == {
        "director",
        "photo",
        "video",
        "audio",
        "generation",
    }
    response = api.post(f"{URL}/conversations", json={"agent": "director"}, headers=headers)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "assistant_unavailable"
    assert count(db_session, AssistantConversation) == 0
    assert api.get(f"{URL}/conversations", headers=headers).json() == {"items": []}


def test_requires_authentication(api) -> None:
    assert api.get(f"{URL}/status").status_code == 401


def start(api, headers, agent="director") -> dict:
    response = api.post(f"{URL}/conversations", json={"agent": agent}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def send(api, headers, conversation_id, content="Plan a moody portrait series") -> dict:
    response = api.post(
        f"{URL}/conversations/{conversation_id}/messages",
        json={"content": content},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_conversation_with_proposed_actions_confirmed_by_the_user(api, headers, db_session) -> None:
    reply = tool_reply(
        ("create_project", {"name": "Portraits", "kind": "photo"}),
        ("open_studio", {"studio": "photo-studio"}),
        ("create_project", {"name": "", "kind": "nope"}),
    )
    with serve(ollama_routes(reply)) as server:
        configure(assistant_ollama_url=server.url, assistant_ollama_model="llama3.1")
        assert api.get(f"{URL}/status", headers=headers).json()["configured"] is True
        conversation = start(api, headers)
        exchange = send(api, headers, conversation["id"])
        request = server.calls("POST", "/api/chat")[0].json()
    assert request["messages"][0]["role"] == "system"
    assert request["messages"][-1] == {"role": "user", "content": "Plan a moody portrait series"}
    assert {t["function"]["name"] for t in request["tools"]} == {
        "create_project",
        "start_generation",
        "save_preset",
        "open_studio",
    }
    answer = exchange["reply"]
    assert answer["provider"] == "ollama"
    assert [a["status"] for a in answer["actions"]] == ["proposed", "proposed", "invalid"]
    # Nothing ran yet.
    assert count(db_session, Project) == 0

    create_id, open_id, invalid_id = (a["id"] for a in answer["actions"])
    base = f"{URL}/conversations/{conversation['id']}/actions"
    done = api.post(f"{base}/{create_id}/confirm", headers=headers)
    assert done.status_code == 200, done.text
    action = done.json()["actions"][0]
    assert action["status"] == "done" and action["result"]["project_id"]
    assert count(db_session, Project) == 1
    again = api.post(f"{base}/{create_id}/confirm", headers=headers)
    assert again.status_code == 409
    rejected = api.post(f"{base}/{open_id}/reject", headers=headers).json()
    assert rejected["actions"][1]["status"] == "rejected"
    assert api.post(f"{base}/{invalid_id}/confirm", headers=headers).status_code == 409

    detail = api.get(f"{URL}/conversations/{conversation['id']}", headers=headers).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant"]
    assert detail["title"] == "Plan a moody portrait series"
    listed = api.get(f"{URL}/conversations", headers=headers).json()["items"]
    assert [c["id"] for c in listed] == [conversation["id"]]


def test_start_generation_action_fails_honestly_without_engine(api, headers) -> None:
    reply = tool_reply(
        ("start_generation", {"prompt": "A lighthouse at dusk", "aspect_ratio": "3:2"})
    )
    with serve(ollama_routes(reply)) as server:
        configure(assistant_ollama_url=server.url, assistant_ollama_model="llama3.1")
        conversation = start(api, headers, "generation")
        action = send(api, headers, conversation["id"])["reply"]["actions"][0]
        result = api.post(
            f"{URL}/conversations/{conversation['id']}/actions/{action['id']}/confirm",
            headers=headers,
        ).json()
    assert result["actions"][0]["status"] == "failed"
    assert "Aucun moteur de génération" in result["actions"][0]["error"]


def test_start_generation_action_runs_with_a_provider(api, headers) -> None:
    reply = tool_reply(("start_generation", {"prompt": "A lighthouse at dusk"}))
    with serve(ollama_routes(reply)) as llm, serve(a1111_routes()) as sd:
        configure(
            assistant_ollama_url=llm.url,
            assistant_ollama_model="llama3.1",
            generation_a1111_url=sd.url,
        )
        conversation = start(api, headers, "generation")
        action = send(api, headers, conversation["id"])["reply"]["actions"][0]
        result = api.post(
            f"{URL}/conversations/{conversation['id']}/actions/{action['id']}/confirm",
            headers=headers,
        ).json()
    generation_id = result["actions"][0]["result"]["generation_id"]
    generation = api.get(f"/api/v1/generations/{generation_id}", headers=headers).json()
    assert generation["prompt"] == "A lighthouse at dusk"


def test_agent_cannot_use_tools_it_does_not_declare(api, headers) -> None:
    reply = tool_reply(("start_generation", {"prompt": "x"}))
    with serve(ollama_routes(reply)) as server:
        configure(assistant_ollama_url=server.url, assistant_ollama_model="llama3.1")
        conversation = start(api, headers, "audio")
        action = send(api, headers, conversation["id"])["reply"]["actions"][0]
    assert action["status"] == "invalid"


def test_provider_failure_stores_nothing(api, headers, db_session) -> None:
    with serve(ollama_routes()) as server:
        configure(assistant_ollama_url=server.url, assistant_ollama_model="llama3.1")
        conversation = start(api, headers)
    configure(assistant_ollama_url=closed_port_url(), assistant_ollama_model="llama3.1")
    response = api.post(
        f"{URL}/conversations/{conversation['id']}/messages",
        json={"content": "hi"},
        headers=headers,
    )
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "assistant_provider_failed"
    assert count(db_session, AssistantMessage) == 0


def test_quota_and_isolation(api, headers, user_factory, auth_headers) -> None:
    with serve(ollama_routes()) as server:
        configure(
            assistant_ollama_url=server.url,
            assistant_ollama_model="llama3.1",
            assistant_quota_per_day=1,
        )
        conversation = start(api, headers)
        send(api, headers, conversation["id"])
        refused = api.post(
            f"{URL}/conversations/{conversation['id']}/messages",
            json={"content": "again"},
            headers=headers,
        )
        assert refused.status_code == 429
        assert refused.json()["error"]["code"] == "assistant_quota_exceeded"
    other = auth_headers(user_factory())
    assert api.get(f"{URL}/conversations/{conversation['id']}", headers=other).status_code == 404
    assert api.delete(f"{URL}/conversations/{conversation['id']}", headers=other).status_code == 404
    assert (
        api.delete(f"{URL}/conversations/{conversation['id']}", headers=headers).status_code == 204
    )
    assert api.get(f"{URL}/conversations", headers=headers).json() == {"items": []}
