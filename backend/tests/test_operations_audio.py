"""audio.* operation contract v1 and GET /projects/{id}/audio-state."""

from __future__ import annotations

import uuid

import pytest

from app.models.media import Media
from app.models.projects import Project, ProjectOperation
from tests.test_projects_support import BASE, append, assert_error, create_project


@pytest.fixture
def owner(user_factory):
    return user_factory()


@pytest.fixture
def headers(owner, auth_headers):
    return auth_headers(owner)


@pytest.fixture
def project(api, headers):
    return create_project(api, headers, kind="audio")


@pytest.fixture
def make_media(db_session):
    def make(user, *, content_type="audio/wav", status="ready", duration_ms=None) -> str:
        media = Media(
            owner_id=user.id,
            filename="take.wav",
            content_type=content_type,
            size_bytes=10,
            checksum_sha256="0" * 64,
            status=status,
            storage_key=f"test/{uuid.uuid4()}",
            duration_ms=duration_ms,
        )
        db_session.add(media)
        db_session.commit()
        return str(media.id)

    return make


def head(api, headers, project):
    return api.get(f"{BASE}/{project['id']}", headers=headers).json()["head_sequence"]


def edit(api, headers, project, type, parameters):
    return append(
        api, headers, project["id"], head(api, headers, project), type=type, parameters=parameters
    )


def edit_ok(api, headers, project, type, parameters):
    response = edit(api, headers, project, type, parameters)
    assert response.status_code == 201, response.text
    return response.json()


def history(api, headers, project, action):
    response = api.post(
        f"{BASE}/{project['id']}/operations/{action}",
        json={
            "base_sequence": head(api, headers, project),
            "client_operation_id": str(uuid.uuid4()),
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text


def audio_state(api, headers, project):
    response = api.get(f"{BASE}/{project['id']}/audio-state", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def new_id() -> str:
    return str(uuid.uuid4())


# --- Validation --------------------------------------------------------------


@pytest.mark.parametrize(
    ("type", "parameters", "stored"),
    [
        ("audio.gain", {"gain_db": -3}, {"gain_db": -3.0}),
        ("audio.gain", {"gain_db": 12}, {"gain_db": 12.0}),
        ("audio.fade", {"fade_in_ms": 500}, None),
        ("audio.fade", {"fade_in_ms": 0, "fade_out_ms": 600_000}, None),
        ("audio.trim", {"in_ms": 0, "out_ms": None}, None),
        ("audio.trim", {"in_ms": 100, "out_ms": 200}, None),
    ],
)
def test_valid_audio_operations_are_stored_normalized(
    api, headers, project, type, parameters, stored
):
    operation = edit_ok(api, headers, project, type, parameters)
    assert operation["parameters"] == (parameters if stored is None else stored)


@pytest.mark.parametrize(
    ("type", "parameters", "location"),
    [
        ("audio.source", {}, ["media_id"]),
        ("audio.gain", {}, ["gain_db"]),
        ("audio.gain", {"gain_db": -61}, ["gain_db"]),
        ("audio.gain", {"gain_db": 12.5}, ["gain_db"]),
        ("audio.gain", {"gain_db": "3"}, ["gain_db"]),
        ("audio.fade", {}, []),
        ("audio.fade", {"fade_in_ms": 600_001}, ["fade_in_ms"]),
        ("audio.fade", {"fade_out_ms": -1}, ["fade_out_ms"]),
        ("audio.fade", {"fade_out_ms": 10.5}, ["fade_out_ms"]),
        ("audio.trim", {"in_ms": 0}, ["out_ms"]),
        ("audio.trim", {"in_ms": 200, "out_ms": 200}, []),
        ("audio.region_set", {"region_id": new_id(), "start_ms": 5, "end_ms": 5}, []),
        ("audio.region_set", {"region_id": new_id(), "start_ms": 0}, ["end_ms"]),
        (
            "audio.region_set",
            {"region_id": new_id(), "start_ms": 0, "end_ms": 5, "label": "x" * 101},
            ["label"],
        ),
        ("audio.region_remove", {"region_id": "nope"}, ["region_id"]),
    ],
)
def test_invalid_parameters_answer_422_with_details(
    api, headers, project, type, parameters, location
):
    error = assert_error(
        edit(api, headers, project, type, parameters), 422, "invalid_operation_parameters"
    )
    assert type in error["message"]
    for detail in error["details"]:
        assert detail["location"][:2] == ["body", "parameters"]
    assert error["details"][0]["location"][2:][: len(location)] == location
    assert head(api, headers, project) == 0


def test_unknown_audio_types_are_refused(api, headers, project):
    for type in ("audio.reverb", "audio.gain.extra"):
        error = assert_error(edit(api, headers, project, type, {}), 422, "unknown_operation_type")
        assert "audio.gain" in error["known_types"]
    assert head(api, headers, project) == 0


@pytest.mark.parametrize(
    ("content_type", "status", "code"),
    [
        ("video/mp4", "ready", "media_not_audio"),
        ("image/png", "ready", "media_not_audio"),
        ("audio/mpeg", "pending_upload", "media_not_ready"),
        ("audio/flac", "failed", "media_not_ready"),
    ],
)
def test_audio_source_refuses_unsuitable_media(
    api, headers, project, make_media, owner, content_type, status, code
):
    media_id = make_media(owner, content_type=content_type, status=status)
    error = assert_error(
        edit(api, headers, project, "audio.source", {"media_id": media_id}), 422, code
    )
    assert error["details"][0]["location"] == ["body", "parameters", "media_id"]


def test_audio_source_of_another_user_is_not_found(api, headers, project, make_media, user_factory):
    media_id = make_media(user_factory())
    response = edit(api, headers, project, "audio.source", {"media_id": media_id})
    assert_error(response, 422, "media_not_found")


def test_times_are_checked_against_a_known_source_duration(
    api, headers, project, make_media, owner
):
    media_id = make_media(owner, duration_ms=30_000)
    edit_ok(api, headers, project, "audio.source", {"media_id": media_id})
    error = assert_error(
        edit(api, headers, project, "audio.trim", {"in_ms": 0, "out_ms": 30_001}),
        422,
        "time_outside_media",
    )
    assert error["media_duration_ms"] == 30_000
    assert error["details"][0]["location"] == ["body", "parameters", "out_ms"]
    assert_error(
        edit(api, headers, project, "audio.trim", {"in_ms": 30_000, "out_ms": None}),
        422,
        "time_outside_media",
    )
    region = {"region_id": new_id(), "start_ms": 29_000, "end_ms": 31_000}
    assert_error(edit(api, headers, project, "audio.region_set", region), 422, "time_outside_media")
    edit_ok(api, headers, project, "audio.trim", {"in_ms": 1_000, "out_ms": 30_000})
    edit_ok(api, headers, project, "audio.region_set", {**region, "end_ms": 30_000})


def test_times_are_accepted_when_the_duration_is_unknown(api, headers, project, make_media, owner):
    # No source yet, then a source whose duration was never recorded.
    edit_ok(api, headers, project, "audio.trim", {"in_ms": 0, "out_ms": 86_400_000})
    edit_ok(api, headers, project, "audio.source", {"media_id": make_media(owner)})
    edit_ok(api, headers, project, "audio.trim", {"in_ms": 3_600_000, "out_ms": 7_200_000})
    assert audio_state(api, headers, project)["trim"] == {"in_ms": 3_600_000, "out_ms": 7_200_000}


def test_removing_an_unknown_region_is_refused(api, headers, project):
    response = edit(api, headers, project, "audio.region_remove", {"region_id": new_id()})
    error = assert_error(response, 422, "region_not_found")
    assert error["details"][0]["location"] == ["body", "parameters", "region_id"]


# --- Audio state -------------------------------------------------------------


def test_audio_state_of_a_new_project_is_neutral(api, headers, project):
    assert audio_state(api, headers, project) == {
        "schema_version": 1,
        "project_id": project["id"],
        "head_sequence": 0,
        "source_media_id": None,
        "gain_db": 0.0,
        "fade": {"fade_in_ms": 0, "fade_out_ms": 0},
        "trim": {"in_ms": 0, "out_ms": None},
        "regions": [],
        "tracks": [],
        "clips": [],
        "master": {"gain_db": 0.0, "limiter": None},
        "applied_sequences": [],
        "ignored_sequences": [],
    }


def test_audio_state_applies_the_last_value_of_each_field(api, headers, project, make_media, owner):
    first, second = make_media(owner), make_media(owner, content_type="audio/mpeg")
    r1, r2 = new_id(), new_id()
    edit_ok(api, headers, project, "audio.source", {"media_id": first})  # 1
    edit_ok(api, headers, project, "audio.gain", {"gain_db": 3})  # 2
    edit_ok(api, headers, project, "text.note", {"free": 1})  # 3, ignored
    edit_ok(api, headers, project, "audio.fade", {"fade_in_ms": 1_000, "fade_out_ms": 2_000})  # 4
    edit_ok(api, headers, project, "audio.fade", {"fade_out_ms": 500})  # 5
    edit_ok(api, headers, project, "audio.trim", {"in_ms": 100, "out_ms": 9_000})  # 6
    region = {"region_id": r1, "start_ms": 5_000, "end_ms": 6_000, "label": "  Chorus  "}
    edit_ok(api, headers, project, "audio.region_set", region)  # 7
    edit_ok(
        api, headers, project, "audio.region_set", {"region_id": r2, "start_ms": 0, "end_ms": 1}
    )  # 8
    edit_ok(api, headers, project, "audio.region_set", {**region, "start_ms": 4_000})  # 9
    edit_ok(api, headers, project, "audio.source", {"media_id": second})  # 10
    edit_ok(api, headers, project, "audio.gain", {"gain_db": -1.5})  # 11

    state = audio_state(api, headers, project)
    assert state["source_media_id"] == second
    assert state["gain_db"] == -1.5
    assert state["fade"] == {"fade_in_ms": 1_000, "fade_out_ms": 500}
    assert state["trim"] == {"in_ms": 100, "out_ms": 9_000}
    assert state["regions"] == [
        {"region_id": r2, "start_ms": 0, "end_ms": 1, "label": None},
        {"region_id": r1, "start_ms": 4_000, "end_ms": 6_000, "label": "Chorus"},
    ]
    assert state["applied_sequences"] == [1, 2, 4, 5, 6, 7, 8, 9, 10, 11]
    assert state["ignored_sequences"] == [3]

    edit_ok(api, headers, project, "audio.region_remove", {"region_id": r2})  # 12
    assert [r["region_id"] for r in audio_state(api, headers, project)["regions"]] == [r1]


def test_audio_state_follows_undo_redo_and_version_restore(api, headers, project):
    pid = project["id"]
    region = new_id()
    edit_ok(api, headers, project, "audio.gain", {"gain_db": 6})  # 1
    version = api.post(f"{BASE}/{pid}/versions", json={"name": "v"}, headers=headers).json()
    edit_ok(
        api,
        headers,
        project,
        "audio.region_set",
        {"region_id": region, "start_ms": 0, "end_ms": 10},
    )  # 2
    edit_ok(api, headers, project, "audio.gain", {"gain_db": -6})  # 3

    history(api, headers, project, "undo")
    state = audio_state(api, headers, project)
    assert state["gain_db"] == 6 and len(state["regions"]) == 1
    history(api, headers, project, "redo")
    assert audio_state(api, headers, project)["gain_db"] == -6
    history(api, headers, project, "undo")
    history(api, headers, project, "undo")
    assert audio_state(api, headers, project)["regions"] == []
    # The region was undone: removing it is refused.
    response = edit(api, headers, project, "audio.region_remove", {"region_id": region})
    assert_error(response, 422, "region_not_found")

    history(api, headers, project, "redo")
    edit_ok(api, headers, project, "audio.region_remove", {"region_id": region})
    restored = api.post(
        f"{BASE}/{pid}/versions/{version['id']}/restore",
        json={"base_sequence": head(api, headers, project), "client_operation_id": new_id()},
        headers=headers,
    )
    assert restored.status_code == 201, restored.text
    state = audio_state(api, headers, project)
    assert state["gain_db"] == 6 and state["regions"] == [] and state["applied_sequences"] == [1]


def test_replay_ignores_operations_that_cannot_apply(api, headers, project, db_session):
    rows = [
        ("audio.region_remove", {"region_id": str(uuid.uuid4())}),
        ("audio.gain", {"gain_db": 100}),
        ("audio.volume", {"x": 1}),
        ("audio.gain", {"gain_db": 2}),
    ]
    for sequence, (type, parameters) in enumerate(rows, start=1):
        db_session.add(
            ProjectOperation(
                project_id=uuid.UUID(project["id"]),
                sequence=sequence,
                type=type,
                parameters=parameters,
                client_operation_id=uuid.uuid4(),
            )
        )
    db_session.get(Project, uuid.UUID(project["id"])).head_sequence = len(rows)
    db_session.commit()
    state = audio_state(api, headers, project)
    assert state["gain_db"] == 2
    assert state["applied_sequences"] == [4]
    assert state["ignored_sequences"] == [1, 2, 3]


@pytest.mark.parametrize("kind", ["audio", "mixed"])
def test_audio_state_for_audio_and_mixed_projects(api, headers, kind):
    project = create_project(api, headers, kind=kind)
    assert audio_state(api, headers, project)["regions"] == []


@pytest.mark.parametrize("kind", ["photo", "video"])
def test_audio_state_refused_for_other_kinds(api, headers, kind):
    project = create_project(api, headers, kind=kind)
    response = api.get(f"{BASE}/{project['id']}/audio-state", headers=headers)
    assert_error(response, 409, "not_an_audio_project")


def test_audio_state_requires_authentication_and_an_owned_project(
    api, headers, project, user_factory, auth_headers
):
    url = f"{BASE}/{project['id']}/audio-state"
    assert api.get(url).status_code == 401
    assert api.get(url, headers=auth_headers(user_factory())).status_code == 404
