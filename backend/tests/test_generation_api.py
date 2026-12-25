"""Generation API on a server without engine (the default) and with a fake engine."""

from __future__ import annotations

import uuid

import pytest
from fastapi.routing import APIRoute
from sqlalchemy import func, select

from app.api.routes import generation as generation_routes
from app.core.database import utcnow
from app.core.rate_limit import MemoryRateLimiter
from app.models.generation import Generation
from app.models.jobs import Job
from app.models.projects import Project
from app.services import generation_engines
from app.services.generation import GENERATION_JOB
from app.services.storage import get_storage
from tests.conftest import make_settings
from tests.test_generation_support import FAKE_ENGINE, FakeEngine, add_media

URL = "/api/v1/generations"


def body(**fields):
    return {"kind": "image", "prompt": "A lighthouse at dusk", **fields}


@pytest.fixture
def user(user_factory):
    return user_factory()


@pytest.fixture
def headers(user, auth_headers):
    return auth_headers(user)


def count(db_session, model) -> int:
    db_session.expire_all()
    return db_session.scalar(select(func.count()).select_from(model))


# --- Without engine (default) ------------------------------------------------------


def test_default_settings_have_no_engine():
    assert make_settings().generation_engine is None
    assert generation_engines.ENGINE_FACTORIES == {}
    assert generation_engines.get_engine(make_settings()) is None


def test_engines_list_nothing_by_default(api, headers):
    response = api.get(f"{URL}/engines", headers=headers)
    assert response.status_code == 200, response.text
    assert response.json() == {"available_kinds": [], "engines": []}


@pytest.mark.parametrize("kind", ["image", "video"])
def test_create_without_engine_answers_503_and_stores_nothing(api, headers, db_session, kind):
    response = api.post(URL, json=body(kind=kind), headers=headers)
    assert response.status_code == 503, response.text
    assert response.json()["error"] == {
        "code": "generation_engine_unavailable",
        "message": "Aucun moteur de génération n'est configuré sur ce serveur.",
    }
    assert count(db_session, Generation) == 0
    assert count(db_session, Job) == 0
    assert api.get(URL, headers=headers).json() == {"items": [], "next_cursor": None}


def test_unknown_engine_name_is_treated_as_no_engine(app, api, headers, settings):
    app.state.settings = settings.model_copy(update={"generation_engine": "not-registered"})
    assert api.get(f"{URL}/engines", headers=headers).json()["available_kinds"] == []
    response = api.post(URL, json=body(), headers=headers)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "generation_engine_unavailable"


def test_unknown_ids_answer_404(api, headers):
    missing = uuid.uuid4()
    for response in (
        api.get(f"{URL}/{missing}", headers=headers),
        api.post(f"{URL}/{missing}/cancel", headers=headers),
    ):
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "not_found"


def test_every_route_requires_a_token(api):
    for method, path in (
        ("GET", f"{URL}/engines"),
        ("GET", URL),
        ("POST", URL),
        ("GET", f"{URL}/{uuid.uuid4()}"),
        ("POST", f"{URL}/{uuid.uuid4()}/cancel"),
    ):
        response = api.request(method, path, json=body())
        assert response.status_code == 401, (method, path)


def test_every_route_has_one_per_user_rate_limit():
    from tests.test_media_rate_limits import _limits_of

    names = set()
    for route in generation_routes.router.routes:
        assert isinstance(route, APIRoute)
        limits = _limits_of(route)
        assert len(limits) == 1, route.path
        assert limits[0]["per"] == "user"
        names.add(limits[0]["name"])
    assert len(names) == len(generation_routes.router.routes)


# --- With a fake engine (tests only) -------------------------------------------------


@pytest.fixture
def engine(monkeypatch):
    fake = FakeEngine()
    monkeypatch.setitem(generation_engines.ENGINE_FACTORIES, FAKE_ENGINE, lambda _settings: fake)
    return fake


@pytest.fixture
def settings(database_url, tmp_path, request):
    # The fake engine is configured only for the tests that use the ``engine`` fixture.
    configured = "engine" in request.fixturenames
    return make_settings(
        database_url=database_url,
        media_storage_path=tmp_path / "media",
        generation_engine=FAKE_ENGINE if configured else None,
    )


@pytest.fixture
def storage(settings):
    return get_storage(settings)


def test_engines_list_the_configured_engine(api, headers, engine):
    response = api.get(f"{URL}/engines", headers=headers)
    assert response.json() == {
        "available_kinds": ["image"],
        "engines": [{"name": FAKE_ENGINE, "kinds": ["image"]}],
    }


def test_kind_not_supported_by_the_engine_answers_503(api, headers, engine, db_session):
    response = api.post(URL, json=body(kind="video"), headers=headers)
    assert response.status_code == 503
    error = response.json()["error"]
    assert error["code"] == "generation_engine_unavailable"
    assert error["kind"] == "video"
    assert count(db_session, Generation) == 0


def test_create_stores_the_request_and_queues_its_job(api, headers, engine, db_session, user):
    response = api.post(
        URL,
        json=body(prompt="  A lighthouse  ", parameters={"width": 512, "height": 768, "seed": 7}),
        headers=headers,
    )
    assert response.status_code == 201, response.text
    created = response.json()
    assert created["kind"] == "image"
    assert created["prompt"] == "A lighthouse"
    assert created["parameters"] == {"width": 512, "height": 768, "seed": 7}
    assert created["status"] == "queued"
    assert created["progress"] == 0
    assert created["result_media_id"] is None
    assert created["error"] is None
    assert created["engine"] == FAKE_ENGINE
    assert created["input_media_ids"] == [] and created["project_id"] is None
    job = db_session.get(Job, uuid.UUID(created["job_id"]))
    assert job.type == GENERATION_JOB and job.owner_id == user.id
    assert job.resource_id == uuid.UUID(created["id"])
    assert api.get(f"{URL}/{created['id']}", headers=headers).json() == created
    assert engine.tasks == []  # nothing runs in the request


@pytest.mark.parametrize(
    "changes",
    [
        {"prompt": ""},
        {"prompt": "   "},
        {"prompt": "x" * 2001},
        {"prompt": "a\x00b"},
        {"kind": "audio"},
        {"kind": None},
        {"parameters": {"width": 512}},
        {"parameters": {"width": 4096, "height": 512}},
        {"parameters": {"width": 513, "height": 512}},
        {"parameters": {"width": 512, "height": 512, "aspect_ratio": "1:1"}},
        {"parameters": {"aspect_ratio": "5:1"}},
        {"parameters": {"steps": 0}},
        {"parameters": {"steps": 151}},
        {"parameters": {"seed": -1}},
        {"parameters": {"seed": 2**32}},
        {"parameters": {"guidance_scale": 31}},
        {"parameters": {"duration_ms": 2000}},  # a video parameter on an image
        {"parameters": {"unknown": 1}},
        {"parameters": {"negative_prompt": "n" * 1001}},
        {"input_media_ids": [str(uuid.uuid4()) for _ in range(5)]},
        {"input_media_ids": ["not-a-uuid"]},
        {"unexpected": True},
    ],
)
def test_invalid_requests_are_422(api, headers, engine, db_session, changes):
    response = api.post(URL, json=body(**changes), headers=headers)
    assert response.status_code == 422, (changes, response.text)
    assert response.json()["error"]["code"] == "validation_error"
    assert count(db_session, Generation) == 0


def test_duplicate_inputs_are_422(api, headers, engine):
    media_id = str(uuid.uuid4())
    response = api.post(URL, json=body(input_media_ids=[media_id, media_id]), headers=headers)
    assert response.status_code == 422


def test_video_parameters_are_validated_for_video(api, headers, engine):
    engine.supported = frozenset({"image", "video"})
    parameters = {"duration_ms": 4000, "fps": 24, "aspect_ratio": "16:9"}
    ok = api.post(URL, json=body(kind="video", parameters=parameters), headers=headers)
    assert ok.status_code == 201, ok.text
    assert ok.json()["parameters"] == parameters
    for parameters in ({"duration_ms": 31_000}, {"fps": 0}, {"width": 2048, "height": 2048}):
        response = api.post(URL, json=body(kind="video", parameters=parameters), headers=headers)
        assert response.status_code == 422, parameters


def test_inputs_must_be_own_ready_media_of_a_usable_type(
    api, headers, engine, db_session, user, user_factory, storage
):
    other = add_media(db_session, None, user_factory().id)
    pending = add_media(db_session, None, user.id, status="processing")
    audio = add_media(db_session, None, user.id, content_type="audio/mpeg")
    video = add_media(db_session, None, user.id, content_type="video/mp4")
    cases = [
        (other, 404, "media_not_found"),
        (pending, 409, "media_not_ready"),
        (audio, 422, "input_media_unsupported"),
        (video, 422, "input_media_unsupported"),  # image generation takes images only
    ]
    for media, status_code, code in cases:
        response = api.post(URL, json=body(input_media_ids=[str(media.id)]), headers=headers)
        assert response.status_code == status_code, (code, response.text)
        assert response.json()["error"]["code"] == code
        assert response.json()["error"]["media_id"] == str(media.id)
    assert count(db_session, Generation) == 0
    ready = add_media(db_session, None, user.id)
    response = api.post(URL, json=body(input_media_ids=[str(ready.id)]), headers=headers)
    assert response.status_code == 201
    assert response.json()["input_media_ids"] == [str(ready.id)]


def test_project_must_be_own_and_not_trashed(api, headers, engine, db_session, user, user_factory):
    mine = Project(owner_id=user.id, name="Mine", kind="photo")
    trashed = Project(owner_id=user.id, name="Old", kind="photo", deleted_at=utcnow())
    theirs = Project(owner_id=user_factory().id, name="Theirs", kind="photo")
    db_session.add_all([mine, trashed, theirs])
    db_session.commit()
    for project in (trashed, theirs):
        response = api.post(URL, json=body(project_id=str(project.id)), headers=headers)
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "project_not_found"
    response = api.post(URL, json=body(project_id=str(mine.id)), headers=headers)
    assert response.status_code == 201
    assert response.json()["project_id"] == str(mine.id)


def test_idempotency_key_replays_the_first_request(
    api, headers, engine, db_session, user_factory, auth_headers
):
    keyed = {**headers, "Idempotency-Key": "retry-1"}
    first = api.post(URL, json=body(), headers=keyed)
    assert first.status_code == 201
    again = api.post(URL, json=body(), headers=keyed)
    assert again.status_code == 200
    assert again.json() == first.json()
    assert count(db_session, Generation) == 1
    conflict = api.post(URL, json=body(prompt="Something else"), headers=keyed)
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "idempotency_key_reused"
    # Keys are per user.
    other = {**auth_headers(user_factory()), "Idempotency-Key": "retry-1"}
    assert api.post(URL, json=body(), headers=other).status_code == 201
    bad = api.post(URL, json=body(), headers={**headers, "Idempotency-Key": "bad key!"})
    assert bad.status_code == 422


def test_list_is_paginated_filtered_and_isolated(api, headers, engine, user_factory, auth_headers):
    engine.supported = frozenset({"image", "video"})
    ids = []
    for index in range(3):
        kind = "video" if index == 1 else "image"
        response = api.post(URL, json=body(kind=kind, prompt=f"p{index}"), headers=headers)
        ids.append(response.json()["id"])
    page = api.get(URL, params={"limit": 2}, headers=headers).json()
    assert [item["id"] for item in page["items"]] == ids[::-1][:2]
    rest = api.get(URL, params={"limit": 2, "cursor": page["next_cursor"]}, headers=headers).json()
    assert [item["id"] for item in rest["items"]] == [ids[0]]
    assert rest["next_cursor"] is None
    videos = api.get(URL, params={"kind": "video"}, headers=headers).json()["items"]
    assert [item["id"] for item in videos] == [ids[1]]
    queued = api.get(URL, params={"status": "queued"}, headers=headers).json()["items"]
    assert len(queued) == 3
    assert api.get(URL, params={"status": "succeeded"}, headers=headers).json()["items"] == []
    assert api.get(URL, params={"cursor": "%%%"}, headers=headers).status_code == 422

    intruder = auth_headers(user_factory())
    assert api.get(URL, headers=intruder).json()["items"] == []
    for generation_id in ids:
        assert api.get(f"{URL}/{generation_id}", headers=intruder).status_code == 404
        assert api.post(f"{URL}/{generation_id}/cancel", headers=intruder).status_code == 404
    assert all(item["status"] == "queued" for item in api.get(URL, headers=headers).json()["items"])


def test_cancel_a_queued_generation(api, headers, engine, app, settings):
    from tests.test_generation_support import run_generation_jobs

    created = api.post(URL, json=body(), headers=headers).json()
    response = api.post(f"{URL}/{created['id']}/cancel", headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "cancelled"
    again = api.post(f"{URL}/{created['id']}/cancel", headers=headers)
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "generation_not_cancellable"
    assert run_generation_jobs(app.state.database, settings) == []
    assert engine.tasks == []


def test_create_is_rate_limited_per_user(app, api, headers, engine, user_factory, auth_headers):
    app.state.rate_limiter = MemoryRateLimiter(clock=lambda: 1_800_000_030.0)
    for _ in range(generation_routes.CREATE_LIMIT):
        assert api.post(URL, json=body(prompt=""), headers=headers).status_code == 422
    limited = api.post(URL, json=body(), headers=headers)
    assert limited.status_code == 429
    assert "retry-after" in limited.headers
    assert api.post(URL, json=body(), headers=auth_headers(user_factory())).status_code == 201
