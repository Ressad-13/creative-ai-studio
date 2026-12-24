"""video.* operation contract v1 (timeline clips) and GET /projects/{id}/video-state."""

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
    return create_project(api, headers, kind="video")


@pytest.fixture
def make_media(db_session):
    def make(user, *, content_type="video/mp4", status="ready", duration_ms=None) -> str:
        media = Media(
            owner_id=user.id,
            filename="clip.mp4",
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


def video_state(api, headers, project):
    response = api.get(f"{BASE}/{project['id']}/video-state", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def new_id() -> str:
    return str(uuid.uuid4())


def add_clip(api, headers, project, media_id, clip_id=None, **values):
    clip_id = clip_id or new_id()
    parameters = {"clip_id": clip_id, "media_id": media_id, "track": 0, "start_ms": 0, **values}
    edit_ok(api, headers, project, "video.clip_add", parameters)
    return clip_id


def clips_by_id(state):
    return {clip["clip_id"]: clip for clip in state["clips"]}


# --- Validation --------------------------------------------------------------


@pytest.mark.parametrize(
    ("type", "parameters", "location"),
    [
        ("video.clip_add", {"media_id": new_id(), "track": 0, "start_ms": 0}, ["clip_id"]),
        ("video.clip_add", {"clip_id": new_id(), "media_id": new_id(), "start_ms": 0}, ["track"]),
        (
            "video.clip_add",
            {"clip_id": new_id(), "media_id": new_id(), "track": 16, "start_ms": 0},
            ["track"],
        ),
        (
            "video.clip_add",
            {"clip_id": new_id(), "media_id": new_id(), "track": 0, "start_ms": -1},
            ["start_ms"],
        ),
        (
            "video.clip_add",
            {"clip_id": new_id(), "media_id": new_id(), "track": 0, "start_ms": 1.5},
            ["start_ms"],
        ),
        (
            "video.clip_add",
            {"clip_id": new_id(), "media_id": new_id(), "track": 0, "start_ms": "0"},
            ["start_ms"],
        ),
        (
            "video.clip_add",
            {"clip_id": new_id(), "media_id": new_id(), "track": 0, "start_ms": 86_400_001},
            ["start_ms"],
        ),
        (
            "video.clip_add",
            {
                "clip_id": new_id(),
                "media_id": new_id(),
                "track": 0,
                "start_ms": 0,
                "in_ms": 500,
                "out_ms": 500,
            },
            [],
        ),
        (
            "video.clip_add",
            {"clip_id": new_id(), "media_id": new_id(), "track": 0, "start_ms": 0, "x": 1},
            ["x"],
        ),
        ("video.clip_trim", {"clip_id": new_id(), "in_ms": 0}, ["out_ms"]),
        ("video.clip_trim", {"clip_id": new_id(), "in_ms": 10, "out_ms": 5}, []),
        ("video.clip_move", {"clip_id": new_id()}, []),
        ("video.clip_move", {"clip_id": new_id(), "track": True}, ["track"]),
        ("video.clip_split", {"clip_id": new_id(), "at_ms": 0, "new_clip_id": new_id()}, None),
        ("video.clip_split", {"clip_id": "same", "at_ms": 10, "new_clip_id": "same"}, None),
        ("video.clip_remove", {}, ["clip_id"]),
        ("video.clip_volume", {"clip_id": new_id()}, []),
        ("video.clip_volume", {"clip_id": new_id(), "gain_db": 13}, ["gain_db"]),
        ("video.clip_volume", {"clip_id": new_id(), "muted": "yes"}, ["muted"]),
    ],
)
def test_invalid_parameters_answer_422_with_details(
    api, headers, project, type, parameters, location
):
    error = assert_error(
        edit(api, headers, project, type, parameters), 422, "invalid_operation_parameters"
    )
    assert type in error["message"]
    assert error["details"]
    for detail in error["details"]:
        assert detail["location"][:2] == ["body", "parameters"]
    if location is not None:
        assert error["details"][0]["location"][2:][: len(location)] == location
    assert head(api, headers, project) == 0


def test_unknown_video_types_are_refused(api, headers, project):
    for type in ("video.trim", "video.clip_add.extra", "video.effect"):
        error = assert_error(edit(api, headers, project, type, {}), 422, "unknown_operation_type")
        assert "video.clip_add" in error["known_types"]
        assert all(t.startswith("video.") for t in error["known_types"])
    assert head(api, headers, project) == 0


@pytest.mark.parametrize(
    ("content_type", "status", "code"),
    [
        ("image/jpeg", "ready", "media_not_a_video"),
        ("audio/mpeg", "ready", "media_not_a_video"),
        ("video/mp4", "pending_upload", "media_not_ready"),
        ("video/quicktime", "processing", "media_not_ready"),
    ],
)
def test_clip_add_refuses_unsuitable_media(
    api, headers, project, make_media, owner, content_type, status, code
):
    media_id = make_media(owner, content_type=content_type, status=status)
    parameters = {"clip_id": new_id(), "media_id": media_id, "track": 0, "start_ms": 0}
    error = assert_error(edit(api, headers, project, "video.clip_add", parameters), 422, code)
    assert error["details"][0]["location"] == ["body", "parameters", "media_id"]


def test_clip_add_refuses_another_users_media_like_a_missing_one(
    api, headers, project, make_media, user_factory
):
    for media_id in (make_media(user_factory()), new_id()):
        parameters = {"clip_id": new_id(), "media_id": media_id, "track": 0, "start_ms": 0}
        assert_error(
            edit(api, headers, project, "video.clip_add", parameters), 422, "media_not_found"
        )


def test_points_are_checked_against_a_known_duration(api, headers, project, make_media, owner):
    media_id = make_media(owner, duration_ms=10_000)
    base = {"clip_id": new_id(), "media_id": media_id, "track": 0, "start_ms": 0}
    error = assert_error(
        edit(api, headers, project, "video.clip_add", {**base, "out_ms": 10_001}),
        422,
        "time_outside_media",
    )
    assert error["media_duration_ms"] == 10_000
    assert error["details"][0]["location"] == ["body", "parameters", "out_ms"]
    assert_error(
        edit(api, headers, project, "video.clip_add", {**base, "in_ms": 10_000}),
        422,
        "time_outside_media",
    )
    clip_id = add_clip(api, headers, project, media_id, in_ms=0, out_ms=10_000)
    trim = {"clip_id": clip_id, "in_ms": 1_000, "out_ms": 12_000}
    assert_error(edit(api, headers, project, "video.clip_trim", trim), 422, "time_outside_media")
    edit_ok(api, headers, project, "video.clip_trim", {**trim, "out_ms": 9_000})


def test_points_are_accepted_when_the_duration_is_unknown(api, headers, project, make_media, owner):
    media_id = make_media(owner, duration_ms=None)
    clip_id = add_clip(api, headers, project, media_id, in_ms=3_600_000, out_ms=7_200_000)
    clip = clips_by_id(video_state(api, headers, project))[clip_id]
    assert (clip["in_ms"], clip["out_ms"], clip["duration_ms"]) == (3_600_000, 7_200_000, 3_600_000)


def test_clip_references_are_checked_against_the_timeline(api, headers, project, make_media, owner):
    media_id = make_media(owner)
    unknown = new_id()
    for type, parameters in [
        ("video.clip_trim", {"clip_id": unknown, "in_ms": 0, "out_ms": 10}),
        ("video.clip_move", {"clip_id": unknown, "start_ms": 10}),
        ("video.clip_split", {"clip_id": unknown, "at_ms": 10, "new_clip_id": new_id()}),
        ("video.clip_remove", {"clip_id": unknown}),
        ("video.clip_volume", {"clip_id": unknown, "muted": True}),
    ]:
        error = assert_error(edit(api, headers, project, type, parameters), 422, "clip_not_found")
        assert error["details"][0]["location"] == ["body", "parameters", "clip_id"]
    clip_id = add_clip(api, headers, project, media_id, out_ms=5_000)
    again = {"clip_id": clip_id, "media_id": media_id, "track": 1, "start_ms": 0}
    assert_error(edit(api, headers, project, "video.clip_add", again), 422, "clip_already_exists")
    error = assert_error(
        edit(
            api,
            headers,
            project,
            "video.clip_split",
            {"clip_id": clip_id, "at_ms": 1_000, "new_clip_id": clip_id.upper()},
        ),
        422,
        "invalid_operation_parameters",
    )
    assert error["details"]
    for at_ms in (5_000, 6_000):
        split = {"clip_id": clip_id, "at_ms": at_ms, "new_clip_id": new_id()}
        assert_error(
            edit(api, headers, project, "video.clip_split", split), 422, "time_outside_clip"
        )
    assert head(api, headers, project) == 1


def test_validation_does_not_block_an_idempotent_retry(api, headers, project, make_media, owner):
    media_id = make_media(owner)
    client_id = new_id()
    body = {
        "type": "video.clip_add",
        "parameters": {"clip_id": new_id(), "media_id": media_id, "track": 0, "start_ms": 0},
        "base_sequence": 0,
        "client_operation_id": client_id,
    }
    first = api.post(f"{BASE}/{project['id']}/operations", json=body, headers=headers)
    assert first.status_code == 201, first.text
    # The clip now exists: a fresh add would be refused, the retry is answered.
    retry = api.post(f"{BASE}/{project['id']}/operations", json=body, headers=headers)
    assert retry.status_code == 200 and retry.json() == first.json()


# --- Video state -------------------------------------------------------------


def test_video_state_of_a_new_project_is_empty(api, headers, project):
    assert video_state(api, headers, project) == {
        "schema_version": 1,
        "project_id": project["id"],
        "head_sequence": 0,
        "clips": [],
        "tracks": [
            {
                "track": index,
                "kind": "video" if index < 8 else "audio",
                "gain_db": 0.0,
                "muted": False,
                "hidden": False,
            }
            for index in range(16)
        ],
        "texts": [],
        "duration_ms": 0,
        "applied_sequences": [],
        "ignored_sequences": [],
    }


def test_timeline_edits_replay_with_absolute_values(api, headers, project, make_media, owner):
    first, second = make_media(owner, duration_ms=20_000), make_media(owner)
    a = add_clip(api, headers, project, first, in_ms=1_000, out_ms=11_000)  # 1
    b = add_clip(api, headers, project, second, track=1, start_ms=2_000, out_ms=4_000)  # 2
    edit_ok(api, headers, project, "text.note", {"free": True})  # 3, ignored
    edit_ok(
        api,
        headers,
        project,
        "video.clip_trim",
        {"clip_id": a, "in_ms": 2_000, "out_ms": 12_000, "start_ms": 500},
    )  # 4
    edit_ok(api, headers, project, "video.clip_move", {"clip_id": b, "track": 2})  # 5
    edit_ok(api, headers, project, "video.clip_move", {"clip_id": b, "start_ms": 20_000})  # 6
    edit_ok(api, headers, project, "video.clip_volume", {"clip_id": a, "gain_db": -6.5})  # 7
    edit_ok(api, headers, project, "video.clip_volume", {"clip_id": a, "muted": True})  # 8
    c = new_id()
    split = {"clip_id": a, "at_ms": 5_000, "new_clip_id": c}
    edit_ok(api, headers, project, "video.clip_split", split)  # 9

    state = video_state(api, headers, project)
    assert state["head_sequence"] == 9
    assert state["applied_sequences"] == [1, 2, 4, 5, 6, 7, 8, 9]
    assert state["ignored_sequences"] == [3]
    assert [clip["clip_id"] for clip in state["clips"]] == [a, c, b]
    clips = clips_by_id(state)
    assert clips[a] == {
        "clip_id": a,
        "media_id": first,
        "track": 0,
        "start_ms": 500,
        "in_ms": 2_000,
        "out_ms": 5_000,
        "duration_ms": 3_000,
        "end_ms": 3_500,
        "gain_db": -6.5,
        "muted": True,
        "media_kind": "video",
        "transition_in": None,
        "transition_out": None,
        "effects": {"brightness": 0, "contrast": 0, "saturation": 0, "temperature": 0},
        "look": {"name": None, "size": 0, "data": None, "intensity": 100.0},
        "keyframes": {"opacity": [], "scale": [], "x": [], "y": []},
    }
    assert clips[c] == {
        **clips[a],
        "clip_id": c,
        "start_ms": 3_500,
        "in_ms": 5_000,
        "out_ms": 12_000,
        "duration_ms": 7_000,
        "end_ms": 10_500,
    }
    assert (clips[b]["track"], clips[b]["start_ms"], clips[b]["end_ms"]) == (2, 20_000, 24_000)
    assert state["duration_ms"] == 24_000

    edit_ok(api, headers, project, "video.clip_remove", {"clip_id": b})  # 10
    state = video_state(api, headers, project)
    assert set(clips_by_id(state)) == {a, c}
    assert state["duration_ms"] == 10_500


def test_open_ended_clips_have_an_unknown_duration(api, headers, project, make_media, owner):
    media_id = make_media(owner)
    clip_id = add_clip(api, headers, project, media_id, in_ms=1_000)
    state = video_state(api, headers, project)
    assert state["clips"][0]["out_ms"] is None
    assert state["clips"][0]["duration_ms"] is None and state["duration_ms"] is None
    new = new_id()
    split = {"clip_id": clip_id, "at_ms": 60_000, "new_clip_id": new}
    edit_ok(api, headers, project, "video.clip_split", split)
    clips = clips_by_id(video_state(api, headers, project))
    assert clips[clip_id]["out_ms"] == 60_000 and clips[clip_id]["end_ms"] == 59_000
    assert clips[new]["in_ms"] == 60_000 and clips[new]["out_ms"] is None
    assert clips[new]["start_ms"] == 59_000


def test_video_state_follows_undo_redo_and_version_restore(
    api, headers, project, make_media, owner
):
    pid = project["id"]
    media_id = make_media(owner)
    clip_id = add_clip(api, headers, project, media_id, out_ms=1_000)  # 1
    version = api.post(f"{BASE}/{pid}/versions", json={"name": "v"}, headers=headers).json()
    edit_ok(api, headers, project, "video.clip_move", {"clip_id": clip_id, "start_ms": 5_000})  # 2
    edit_ok(api, headers, project, "video.clip_remove", {"clip_id": clip_id})  # 3
    assert video_state(api, headers, project)["clips"] == []

    history(api, headers, project, "undo")  # back to 2
    assert video_state(api, headers, project)["clips"][0]["start_ms"] == 5_000
    history(api, headers, project, "redo")  # 3 again
    assert video_state(api, headers, project)["clips"] == []
    history(api, headers, project, "undo")
    history(api, headers, project, "undo")  # back to 1
    state = video_state(api, headers, project)
    assert state["clips"][0]["start_ms"] == 0
    assert state["applied_sequences"] == [1]

    # After an undo, the clip exists again: references to it are accepted.
    edit_ok(api, headers, project, "video.clip_move", {"clip_id": clip_id, "track": 3})
    restored = api.post(
        f"{BASE}/{pid}/versions/{version['id']}/restore",
        json={"base_sequence": head(api, headers, project), "client_operation_id": new_id()},
        headers=headers,
    )
    assert restored.status_code == 201, restored.text
    state = video_state(api, headers, project)
    assert state["clips"][0]["track"] == 0 and state["applied_sequences"] == [1]


def test_replay_ignores_operations_that_cannot_apply(api, headers, project, db_session):
    """Operations stored without the checks (before this contract) never break the state."""
    clip_id, media_id = uuid.uuid4(), uuid.uuid4()
    rows = [
        ("video.clip_trim", {"clip_id": str(clip_id), "in_ms": 0, "out_ms": 10}),  # unknown clip
        (
            "video.clip_add",
            {"clip_id": str(clip_id), "media_id": str(media_id), "track": 0, "start_ms": 0},
        ),
        (
            "video.clip_add",
            {"clip_id": str(clip_id), "media_id": str(media_id), "track": 1, "start_ms": 0},
        ),
        (
            "video.clip_split",
            {"clip_id": str(clip_id), "at_ms": 0, "new_clip_id": str(uuid.uuid4())},
        ),
        ("video.trim", {"start": 0}),  # free parameters written before the registry
        ("video.clip_move", {"clip_id": str(clip_id), "start_ms": "1"}),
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
    row = db_session.get(Project, uuid.UUID(project["id"]))
    row.head_sequence = len(rows)
    db_session.commit()
    state = video_state(api, headers, project)
    assert state["applied_sequences"] == [2]
    assert state["ignored_sequences"] == [1, 3, 4, 5, 6]
    assert state["clips"][0]["track"] == 0


@pytest.mark.parametrize("kind", ["video", "mixed"])
def test_video_state_for_video_and_mixed_projects(api, headers, kind):
    project = create_project(api, headers, kind=kind)
    assert video_state(api, headers, project)["clips"] == []


@pytest.mark.parametrize("kind", ["photo", "audio"])
def test_video_state_refused_for_other_kinds(api, headers, kind):
    project = create_project(api, headers, kind=kind)
    response = api.get(f"{BASE}/{project['id']}/video-state", headers=headers)
    assert_error(response, 409, "not_a_video_project")


def test_video_state_requires_authentication_and_an_owned_project(
    api, headers, project, user_factory, auth_headers
):
    url = f"{BASE}/{project['id']}/video-state"
    assert api.get(url).status_code == 401
    assert api.get(url, headers=auth_headers(user_factory())).status_code == 404
    assert api.get(f"{BASE}/{new_id()}/video-state", headers=headers).status_code == 404
