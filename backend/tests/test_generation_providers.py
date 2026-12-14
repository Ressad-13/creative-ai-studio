"""Multi-provider layer: registry, states, selection, fallback, quotas, batches.

Providers are exercised over real HTTP against fake local servers
(tests/test_generation_fakes.py); the application never ships or shows them.
"""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy import func, select

from app.models.generation import Generation
from app.services import generation_engines, generation_providers
from app.services.generation_providers import (
    Capability,
    ChatMessage,
    ProviderRouter,
    ToolSpec,
    candidates,
    provider_states,
    target_size,
)
from app.services.storage import get_storage
from tests.conftest import make_settings
from tests.test_generation_fakes import (
    PNG,
    a1111_routes,
    closed_port_url,
    comfyui_routes,
    configure,
    ollama_routes,
    openai_routes,
    providers_off,  # noqa: F401 - fixture
    serve,
)
from tests.test_generation_support import add_media, run_generation_jobs

URL = "/api/v1/generations"


@pytest.fixture(autouse=True)
def _reset_providers():
    configure()
    yield
    generation_providers.configure_provider_settings(None)


@pytest.fixture
def settings(database_url, tmp_path):
    return make_settings(database_url=database_url, media_storage_path=tmp_path / "media")


@pytest.fixture
def database(app):
    return app.state.database


@pytest.fixture
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


def create(api, headers, expected=201, **fields):
    response = api.post(
        URL, json={"kind": "image", "prompt": "A red square", **fields}, headers=headers
    )
    assert response.status_code == expected, response.text
    return response.json()


def fetch(api, headers, generation_id):
    return api.get(f"{URL}/{generation_id}", headers=headers).json()


# --- Default: nothing configured -----------------------------------------------------


def test_every_provider_is_not_configured_by_default(api, headers) -> None:
    assert generation_engines.get_engine(make_settings()) is None
    states = {s.name: s for s in provider_states()}
    assert set(states) == {"a1111", "comfyui", "ollama", "openai_compatible"}
    assert {s.status for s in states.values()} == {"not_configured"}
    body = api.get(f"{URL}/providers", headers=headers).json()
    assert {p["status"] for p in body["providers"]} == {"not_configured"}
    assert body["quota"] == {"limit": 50, "used": 0, "remaining": 50}
    assert api.get(f"{URL}/engines", headers=headers).json() == {
        "available_kinds": [],
        "engines": [],
    }
    error = create(api, headers, expected=503)["error"]
    assert error["code"] == "generation_engine_unavailable"


def test_openai_compatible_needs_the_explicit_enable_flag() -> None:
    configure(
        generation_openai_base_url="http://127.0.0.1:1/v1",
        generation_openai_api_key="local-test-key",
        generation_openai_image_model="m",
    )
    state = {s.name: s for s in provider_states(probe=False)}["openai_compatible"]
    assert state.status == "not_configured"
    assert candidates(Capability.TEXT_TO_IMAGE) == []


def test_misconfigured_providers_are_reported() -> None:
    configure(
        generation_comfyui_url="http://127.0.0.1:1",
        assistant_ollama_url="http://127.0.0.1:1",
        generation_openai_enabled=True,
    )
    states = {s.name: s for s in provider_states(probe=False)}
    assert states["comfyui"].status == "misconfigured"
    assert "CHECKPOINT" in states["comfyui"].message
    assert states["ollama"].status == "misconfigured"
    assert states["openai_compatible"].status == "misconfigured"
    assert states["a1111"].status == "not_configured"


def test_unreachable_provider_is_reported(api, headers) -> None:
    configure(generation_a1111_url=closed_port_url())
    body = api.get(f"{URL}/providers", headers=headers).json()
    a1111 = next(p for p in body["providers"] if p["name"] == "a1111")
    assert a1111["status"] == "unreachable"
    assert a1111["cost"] == 0


# --- AUTOMATIC1111 --------------------------------------------------------------------


def test_a1111_text_to_image_produces_a_real_result(
    api, headers, database, settings, db_session
) -> None:
    with serve(a1111_routes()) as server:
        configure(generation_a1111_url=server.url)
        providers = api.get(f"{URL}/providers", headers=headers).json()["providers"]
        assert next(p for p in providers if p["name"] == "a1111")["status"] == "available"
        assert api.get(f"{URL}/engines", headers=headers).json()["available_kinds"] == ["image"]
        generation = create(
            api,
            headers,
            parameters={"aspect_ratio": "16:9", "steps": 12, "seed": 7, "negative_prompt": "blur"},
        )
        assert generation["engine"] == "auto"
        assert run_generation_jobs(database, settings) == ["succeeded"]
        payload = server.calls("POST", "/sdapi/v1/txt2img")[0].json()
    assert payload["prompt"] == "A red square"
    assert payload["negative_prompt"] == "blur"
    assert (payload["steps"], payload["seed"]) == (12, 7)
    assert payload["width"] > payload["height"]
    done = fetch(api, headers, generation["id"])
    assert done["status"] == "succeeded"
    assert done["engine"] == "a1111"
    media = api.get(f"/api/v1/media/{done['result_media_id']}", headers=headers).json()
    assert media["content_type"] == "image/png"
    with get_storage(settings).open(media_key(db_session, done["result_media_id"])) as handle:
        assert handle.read() == PNG


def media_key(db_session, media_id):
    from app.models.media import Media

    return db_session.get(Media, uuid.UUID(media_id)).storage_key


def test_a1111_image_to_image_sends_the_reference(
    api, headers, database, settings, user, db_session
) -> None:
    reference = add_media(db_session, get_storage(settings), user.id)
    with serve(a1111_routes()) as server:
        configure(generation_a1111_url=server.url)
        generation = create(
            api, headers, input_media_ids=[str(reference.id)], parameters={"strength": 0.4}
        )
        assert run_generation_jobs(database, settings) == ["succeeded"]
        payload = server.calls("POST", "/sdapi/v1/img2img")[0].json()
    assert payload["denoising_strength"] == 0.4
    assert len(payload["init_images"]) == 1
    assert fetch(api, headers, generation["id"])["engine"] == "a1111"


def test_a1111_definitive_error_fails_without_fallback(api, headers, database, settings) -> None:
    routes = a1111_routes()
    routes[("POST", "/sdapi/v1/txt2img")] = lambda r: (400, {"detail": "bad sampler"})
    with serve(routes) as server, serve(comfyui_routes()) as comfy:
        configure(
            generation_a1111_url=server.url,
            generation_comfyui_url=comfy.url,
            generation_comfyui_checkpoint="sd15.safetensors",
            generation_provider_order="a1111,comfyui",
        )
        generation = create(api, headers)
        assert run_generation_jobs(database, settings) == ["failed"]
        assert comfy.calls("POST", "/prompt") == []
    error = fetch(api, headers, generation["id"])["error"]
    assert error["code"] == "provider_http_error"
    assert "bad sampler" in error["message"]


# --- ComfyUI ----------------------------------------------------------------------------


def test_comfyui_builtin_workflow(api, headers, database, settings) -> None:
    with serve(comfyui_routes()) as server:
        configure(
            generation_comfyui_url=server.url, generation_comfyui_checkpoint="sd15.safetensors"
        )
        generation = create(api, headers, parameters={"width": 512, "height": 768, "seed": 3})
        assert run_generation_jobs(database, settings) == ["succeeded"]
        graph = server.calls("POST", "/prompt")[0].json()["prompt"]
        assert server.calls("GET", "/view")
    assert graph["4"]["inputs"]["ckpt_name"] == "sd15.safetensors"
    assert graph["6"]["inputs"]["text"] == "A red square"
    assert graph["5"]["inputs"]["width"] == 512 and graph["5"]["inputs"]["height"] == 768
    assert graph["3"]["inputs"]["seed"] == 3
    assert fetch(api, headers, generation["id"])["engine"] == "comfyui"


def test_comfyui_image_to_image_uploads_the_reference(
    api, headers, database, settings, user, db_session
) -> None:
    reference = add_media(db_session, get_storage(settings), user.id)
    with serve(comfyui_routes()) as server:
        configure(
            generation_comfyui_url=server.url, generation_comfyui_checkpoint="sd15.safetensors"
        )
        create(api, headers, input_media_ids=[str(reference.id)])
        assert run_generation_jobs(database, settings) == ["succeeded"]
        assert server.calls("POST", "/upload/image")
        graph = server.calls("POST", "/prompt")[0].json()["prompt"]
    assert graph["10"]["inputs"]["image"] == "in.png"
    assert graph["3"]["inputs"]["latent_image"] == ["11", 0]


def test_style_references_need_a_provider_declaring_them(
    api, headers, database, settings, user, db_session
) -> None:
    reference = add_media(db_session, get_storage(settings), user.id)
    with serve(comfyui_routes()) as server:
        configure(
            generation_comfyui_url=server.url, generation_comfyui_checkpoint="sd15.safetensors"
        )
        error = create(api, headers, expected=503, style_reference_ids=[str(reference.id)])["error"]
    assert error["code"] == "generation_engine_unavailable"
    assert "style" in error["message"]


# --- Selection and fallback ---------------------------------------------------------------


def test_fallback_to_the_next_provider_when_one_is_unreachable(
    api, headers, database, settings
) -> None:
    with serve(a1111_routes()) as server:
        configure(
            generation_comfyui_url=closed_port_url(),
            generation_comfyui_checkpoint="sd15.safetensors",
            generation_a1111_url=server.url,
            generation_provider_order="comfyui,a1111",
        )
        generation = create(api, headers)
        assert run_generation_jobs(database, settings) == ["succeeded"]
    assert fetch(api, headers, generation["id"])["engine"] == "a1111"


def test_preferred_provider_is_tried_first(api, headers, database, settings) -> None:
    with serve(a1111_routes()) as a1111, serve(comfyui_routes()) as comfy:
        configure(
            generation_a1111_url=a1111.url,
            generation_comfyui_url=comfy.url,
            generation_comfyui_checkpoint="sd15.safetensors",
            generation_provider_order="a1111,comfyui",
        )
        generation = create(api, headers, provider="comfyui")
        assert generation["engine"] == "comfyui"
        assert run_generation_jobs(database, settings) == ["succeeded"]
        assert a1111.calls("POST", "/sdapi/v1/txt2img") == []
    assert fetch(api, headers, generation["id"])["engine"] == "comfyui"


def test_unconfigured_preferred_provider_is_refused(api, headers) -> None:
    with serve(a1111_routes()) as server:
        configure(generation_a1111_url=server.url)
        error = create(api, headers, expected=503, provider="comfyui")["error"]
    assert "not configured" in error["message"]


def test_selection_policy_and_explicit_order() -> None:
    configure(
        generation_a1111_url="http://127.0.0.1:1",
        generation_a1111_quality=2,
        generation_openai_enabled=True,
        generation_openai_base_url="http://127.0.0.1:2/v1",
        generation_openai_api_key="local-test-key",
        generation_openai_image_model="m",
        generation_openai_quality=5,
        generation_openai_cost=0.04,
    )
    assert [p.name for p in candidates(Capability.TEXT_TO_IMAGE)] == ["a1111", "openai_compatible"]
    configure(
        generation_selection="quality",
        generation_a1111_url="http://127.0.0.1:1",
        generation_a1111_quality=2,
        generation_openai_enabled=True,
        generation_openai_base_url="http://127.0.0.1:2/v1",
        generation_openai_api_key="local-test-key",
        generation_openai_image_model="m",
        generation_openai_quality=5,
    )
    assert [p.name for p in candidates(Capability.TEXT_TO_IMAGE)] == ["openai_compatible", "a1111"]
    configure(
        generation_provider_order="openai_compatible",
        generation_a1111_url="http://127.0.0.1:1",
        generation_openai_enabled=True,
        generation_openai_base_url="http://127.0.0.1:2/v1",
        generation_openai_api_key="local-test-key",
        generation_openai_image_model="m",
        generation_openai_cost=1,
    )
    assert [p.name for p in candidates(Capability.TEXT_TO_IMAGE)][0] == "openai_compatible"
    assert ProviderRouter().kinds() == frozenset({"image"})


def test_target_size_from_aspect_ratio() -> None:
    assert target_size({"width": 512, "height": 640}, 1024) == (512, 640)
    width, height = target_size({"aspect_ratio": "16:9"}, 1024)
    assert width % 64 == 0 and height % 64 == 0 and width > height
    assert target_size({}, 1024) is None


# --- OpenAI-compatible and Ollama --------------------------------------------------------


def test_openai_compatible_images_and_chat(api, headers, database, settings) -> None:
    with serve(openai_routes()) as server:
        configure(
            generation_openai_enabled=True,
            generation_openai_base_url=f"{server.url}/v1",
            generation_openai_api_key="local-test-key",
            generation_openai_image_model="img",
            generation_openai_chat_model="chat",
        )
        generation = create(api, headers)
        assert run_generation_jobs(database, settings) == ["succeeded"]
        request = server.calls("POST", "/v1/images/generations")[0]
        assert request.headers["Authorization"] == "Bearer local-test-key"
        reply = generation_providers.chat([ChatMessage("user", "hi")], [])
    assert fetch(api, headers, generation["id"])["engine"] == "openai_compatible"
    assert reply.provider == "openai_compatible"
    assert reply.tool_calls[0].name == "open_studio"
    assert reply.tool_calls[0].arguments == {"studio": "photo-studio"}


def test_ollama_chat_retries_without_tools_when_unsupported() -> None:
    with serve(ollama_routes(tools_supported=False)) as server:
        configure(assistant_ollama_url=server.url, assistant_ollama_model="llama3.1")
        tool = ToolSpec("open_studio", "Open a studio", {"type": "object", "properties": {}})
        reply = generation_providers.chat([ChatMessage("user", "hi")], [tool])
        bodies = [r.json() for r in server.calls("POST", "/api/chat")]
    assert reply.content == "Hello."
    assert "tools" in bodies[0] and "tools" not in bodies[1]
    state = {s.name: s for s in provider_states()}["ollama"]
    assert state.status in ("available", "unreachable")  # server closed after the block


def test_ollama_probe_reports_a_missing_model() -> None:
    with serve(ollama_routes()) as server:
        configure(assistant_ollama_url=server.url, assistant_ollama_model="mistral")
        state = {s.name: s for s in provider_states()}["ollama"]
    assert state.status == "unreachable"
    assert "mistral" in state.message


# --- Quotas and batches -------------------------------------------------------------------


def test_quota_per_day(api, headers, db_session) -> None:
    with serve(a1111_routes()) as server:
        configure(generation_a1111_url=server.url, generation_quota_per_day=2)
        create(api, headers)
        refused = api.post(
            f"{URL}/batch",
            json={"request": {"kind": "image", "prompt": "x"}, "count": 2},
            headers=headers,
        )
        assert refused.status_code == 429
        assert refused.json()["error"]["code"] == "generation_quota_exceeded"
        create(api, headers)
        assert create(api, headers, expected=429)["error"]["code"] == "generation_quota_exceeded"
        quota = api.get(f"{URL}/providers", headers=headers).json()["quota"]
    assert quota == {"limit": 2, "used": 2, "remaining": 0}
    db_session.expire_all()
    assert db_session.scalar(select(func.count()).select_from(Generation)) == 2


def test_batch_variations_share_a_batch_and_vary_the_seed(api, headers) -> None:
    with serve(a1111_routes()) as server:
        configure(generation_a1111_url=server.url)
        response = api.post(
            f"{URL}/batch",
            json={
                "request": {"kind": "image", "prompt": "x", "parameters": {"seed": 10}},
                "count": 3,
            },
            headers=headers,
        )
        assert response.status_code == 201, response.text
        body = response.json()
        random_seeds = api.post(
            f"{URL}/batch",
            json={"request": {"kind": "image", "prompt": "y"}, "count": 2},
            headers=headers,
        ).json()
    assert [g["parameters"]["seed"] for g in body["items"]] == [10, 11, 12]
    assert {g["batch_id"] for g in body["items"]} == {body["batch_id"]}
    listed = api.get(URL, params={"batch_id": body["batch_id"]}, headers=headers).json()["items"]
    assert len(listed) == 3
    assert all(isinstance(g["parameters"]["seed"], int) for g in random_seeds["items"])


def test_batch_refused_without_provider(api, headers) -> None:
    response = api.post(
        f"{URL}/batch",
        json={"request": {"kind": "image", "prompt": "x"}, "count": 2},
        headers=headers,
    )
    assert response.status_code == 503
