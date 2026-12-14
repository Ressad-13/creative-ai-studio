"""Multitrack mix of the audio contract: audio.track_set, track_remove, clip_set,
clip_remove, track_effects and master, replayed into GET /projects/{id}/audio-state."""

from __future__ import annotations

import uuid

import pytest

from app.models.media import Media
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
        json={"base_sequence": head(api, headers, project), "client_operation_id": new_id()},
        headers=headers,
    )
    assert response.status_code == 201, response.text


def audio_state(api, headers, project):
    response = api.get(f"{BASE}/{project['id']}/audio-state", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def new_id() -> str:
    return str(uuid.uuid4())


def track(track_id, position=0, **extra):
    return {
        "track_id": track_id,
        "position": position,
        "gain_db": 0,
        "pan": 0,
        "muted": False,
        "solo": False,
        **extra,
    }


def clip(clip_id, track_id, media_id, **extra):
    return {
        "clip_id": clip_id,
        "track_id": track_id,
        "media_id": media_id,
        "start_ms": 0,
        "in_ms": 0,
        "out_ms": 1000,
        **extra,
    }


def test_new_project_has_an_empty_mix(api, headers, project):
    state = audio_state(api, headers, project)
    assert state["tracks"] == []
    assert state["clips"] == []
    assert state["master"] == {"gain_db": 0.0, "limiter": None}


def test_tracks_clips_effects_and_master_are_replayed(api, headers, project, make_media, owner):
    media = make_media(owner, duration_ms=10_000)
    t1, t2, c1, c2 = new_id(), new_id(), new_id(), new_id()
    edit_ok(api, headers, project, "audio.track_set", track(t2, 1, name="  Music  ", pan=-0.5))
    edit_ok(api, headers, project, "audio.track_set", track(t1, 0, name="", solo=True))
    edit_ok(
        api,
        headers,
        project,
        "audio.clip_set",
        clip(c1, t1, media, start_ms=2000, in_ms=500, out_ms=4000, fade_in_ms=100),
    )
    edit_ok(api, headers, project, "audio.clip_set", clip(c2, t2, media, gain_db=-6))
    effects = {
        "track_id": t1,
        "eq": [
            {"type": "highpass", "frequency_hz": 80, "q": 0.7},
            {"type": "peaking", "frequency_hz": 3000, "gain_db": 3, "q": 1.2},
        ],
        "compressor": {"threshold_db": -20, "ratio": 4, "attack_ms": 5, "release_ms": 120},
        "reverb": {"mix": 0.2, "decay_s": 1.5},
    }
    edit_ok(api, headers, project, "audio.track_effects", effects)
    master = {"gain_db": 2.5, "limiter": {"ceiling_db": -1}}
    edit_ok(api, headers, project, "audio.master", master)

    state = audio_state(api, headers, project)
    assert [t["track_id"] for t in state["tracks"]] == [t1, t2]
    first, second = state["tracks"]
    assert first["name"] is None and first["solo"] is True
    assert second["name"] == "Music" and second["pan"] == -0.5
    assert first["effects"]["eq"][0] == {
        "type": "highpass",
        "frequency_hz": 80.0,
        "gain_db": 0.0,
        "q": 0.7,
    }
    assert first["effects"]["compressor"]["knee_db"] == 6.0
    assert first["effects"]["reverb"] == {"mix": 0.2, "decay_s": 1.5, "pre_delay_ms": 0.0}
    assert second["effects"] == {"eq": [], "compressor": None, "reverb": None}
    assert [c["clip_id"] for c in state["clips"]] == [c2, c1]
    assert state["clips"][1] == {
        "clip_id": c1,
        "track_id": t1,
        "media_id": media,
        "start_ms": 2000,
        "in_ms": 500,
        "out_ms": 4000,
        "gain_db": 0.0,
        "fade_in_ms": 100,
        "fade_out_ms": 0,
    }
    assert state["master"] == {"gain_db": 2.5, "limiter": {"ceiling_db": -1.0, "release_ms": 100.0}}

    # Removing a track removes its clips and effects; undo brings them back.
    edit_ok(api, headers, project, "audio.track_remove", {"track_id": t1})
    state = audio_state(api, headers, project)
    assert [t["track_id"] for t in state["tracks"]] == [t2]
    assert [c["clip_id"] for c in state["clips"]] == [c2]
    history(api, headers, project, "undo")
    state = audio_state(api, headers, project)
    assert [c["clip_id"] for c in state["clips"]] == [c2, c1]
    assert state["tracks"][0]["effects"]["reverb"]["mix"] == 0.2


def test_split_is_two_clip_sets_and_undo_restores_one_at_a_time(
    api, headers, project, make_media, owner
):
    media = make_media(owner)
    t1, c1, c2 = new_id(), new_id(), new_id()
    edit_ok(api, headers, project, "audio.track_set", track(t1))
    edit_ok(api, headers, project, "audio.clip_set", clip(c1, t1, media, out_ms=4000))
    edit_ok(api, headers, project, "audio.clip_set", clip(c1, t1, media, out_ms=1500))
    edit_ok(
        api,
        headers,
        project,
        "audio.clip_set",
        clip(c2, t1, media, start_ms=1500, in_ms=1500, out_ms=4000),
    )
    clips = audio_state(api, headers, project)["clips"]
    assert [(c["start_ms"], c["in_ms"], c["out_ms"]) for c in clips] == [
        (0, 0, 1500),
        (1500, 1500, 4000),
    ]
    history(api, headers, project, "undo")
    history(api, headers, project, "undo")
    clips = audio_state(api, headers, project)["clips"]
    assert [(c["clip_id"], c["out_ms"]) for c in clips] == [(c1, 4000)]


@pytest.mark.parametrize(
    ("type", "parameters", "location"),
    [
        ("audio.track_set", {"track_id": new_id()}, ["position"]),
        ("audio.track_set", {**track(new_id()), "pan": 1.5}, ["pan"]),
        ("audio.track_set", {**track(new_id()), "position": 16}, ["position"]),
        ("audio.track_set", {**track(new_id()), "muted": 1}, ["muted"]),
        ("audio.track_set", {**track(new_id()), "name": "x" * 61}, ["name"]),
        ("audio.track_set", {**track(new_id()), "color": "red"}, ["color"]),
        ("audio.clip_set", clip(new_id(), new_id(), new_id(), in_ms=10, out_ms=10), []),
        ("audio.clip_set", clip(new_id(), new_id(), new_id(), gain_db=13), ["gain_db"]),
        ("audio.clip_set", clip(new_id(), new_id(), new_id(), start_ms=86_400_000), []),
        ("audio.clip_remove", {"clip_id": "x"}, ["clip_id"]),
        (
            "audio.track_effects",
            {"track_id": new_id(), "eq": [], "compressor": None},
            ["reverb"],
        ),
        (
            "audio.track_effects",
            {
                "track_id": new_id(),
                "eq": [{"type": "notch", "frequency_hz": 100}],
                "compressor": None,
                "reverb": None,
            },
            ["eq", 0, "type"],
        ),
        (
            "audio.track_effects",
            {
                "track_id": new_id(),
                "eq": [{"type": "peaking", "frequency_hz": 100}] * 7,
                "compressor": None,
                "reverb": None,
            },
            ["eq"],
        ),
        (
            "audio.track_effects",
            {
                "track_id": new_id(),
                "eq": [],
                "compressor": {"threshold_db": 1, "ratio": 4, "attack_ms": 5, "release_ms": 50},
                "reverb": None,
            },
            ["compressor", "threshold_db"],
        ),
        ("audio.master", {"gain_db": 30, "limiter": None}, ["gain_db"]),
        ("audio.master", {"gain_db": 0, "limiter": {"ceiling_db": 0.5}}, ["limiter"]),
    ],
)
def test_invalid_mix_parameters_answer_422(api, headers, project, type, parameters, location):
    error = assert_error(
        edit(api, headers, project, type, parameters), 422, "invalid_operation_parameters"
    )
    assert error["details"][0]["location"][2:][: len(location)] == location
    assert head(api, headers, project) == 0


def test_mix_operations_are_checked_against_the_head(api, headers, project, make_media, owner):
    media = make_media(owner, duration_ms=5000)
    t1 = new_id()
    missing_track = clip(new_id(), t1, media)
    error = assert_error(
        edit(api, headers, project, "audio.clip_set", missing_track), 422, "track_not_found"
    )
    assert error["details"][0]["location"] == ["body", "parameters", "track_id"]
    assert_error(
        edit(api, headers, project, "audio.track_remove", {"track_id": t1}), 422, "track_not_found"
    )
    effects = {"track_id": t1, "eq": [], "compressor": None, "reverb": None}
    assert_error(
        edit(api, headers, project, "audio.track_effects", effects), 422, "track_not_found"
    )
    assert_error(
        edit(api, headers, project, "audio.clip_remove", {"clip_id": new_id()}),
        422,
        "clip_not_found",
    )
    edit_ok(api, headers, project, "audio.track_set", track(t1))
    error = assert_error(
        edit(api, headers, project, "audio.clip_set", clip(new_id(), t1, media, out_ms=5001)),
        422,
        "time_outside_media",
    )
    assert error["details"][0]["location"] == ["body", "parameters", "out_ms"]
    assert_error(
        edit(
            api,
            headers,
            project,
            "audio.clip_set",
            clip(new_id(), t1, media, in_ms=5000, out_ms=6000),
        ),
        422,
        "time_outside_media",
    )
    edit_ok(api, headers, project, "audio.clip_set", clip(new_id(), t1, media, out_ms=5000))


@pytest.mark.parametrize(
    ("content_type", "status", "code"),
    [
        ("video/mp4", "ready", "media_not_audio"),
        ("audio/wav", "processing", "media_not_ready"),
    ],
)
def test_clip_media_must_be_a_ready_audio(
    api, headers, project, make_media, owner, content_type, status, code
):
    t1 = new_id()
    edit_ok(api, headers, project, "audio.track_set", track(t1))
    media = make_media(owner, content_type=content_type, status=status)
    assert_error(
        edit(api, headers, project, "audio.clip_set", clip(new_id(), t1, media)), 422, code
    )


def test_clip_media_of_another_user_is_not_found(api, headers, project, make_media, user_factory):
    t1 = new_id()
    edit_ok(api, headers, project, "audio.track_set", track(t1))
    media = make_media(user_factory())
    assert_error(
        edit(api, headers, project, "audio.clip_set", clip(new_id(), t1, media)),
        422,
        "media_not_found",
    )


def test_at_most_sixteen_tracks(api, headers, project):
    for index in range(16):
        edit_ok(api, headers, project, "audio.track_set", track(new_id(), index))
    error = assert_error(
        edit(api, headers, project, "audio.track_set", track(new_id(), 0)), 422, "too_many_tracks"
    )
    assert error["max_tracks"] == 16
    assert len(audio_state(api, headers, project)["tracks"]) == 16


def test_mix_types_are_in_the_catalog(api, headers):
    response = api.get(f"{BASE}/operation-types", headers=headers)
    assert response.status_code == 200, response.text
    types = {t["type"]: t for t in response.json()["types"]}
    for name in (
        "audio.track_set",
        "audio.track_remove",
        "audio.clip_set",
        "audio.clip_remove",
        "audio.track_effects",
        "audio.master",
    ):
        assert name in types
        assert types[name]["parameters_schema"]["additionalProperties"] is False
