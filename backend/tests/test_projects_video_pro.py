"""Video studio multitrack additions (contract v1, added types and fields):
audio tracks and track settings, transitions, colour grading, keyframes, text
layers and subtitle import. The server stores and replays them; it never
decodes, renders or encodes media."""

from __future__ import annotations

import pytest

# Fixtures shared with the contract v1 tests.
from tests.test_operations_video import (  # noqa: F401
    add_clip,
    clips_by_id,
    edit,
    edit_ok,
    head,
    headers,
    history,
    make_media,
    new_id,
    owner,
    project,
    video_state,
)
from tests.test_projects_support import assert_error, create_project


@pytest.fixture
def video(make_media, owner):  # noqa: F811
    return make_media(owner, duration_ms=20_000)


@pytest.fixture
def audio(make_media, owner):  # noqa: F811
    return make_media(owner, content_type="audio/mpeg", duration_ms=30_000)


# --- Tracks ------------------------------------------------------------------


def test_audio_media_goes_on_audio_tracks_only(api, headers, project, audio, video):  # noqa: F811
    parameters = {"clip_id": new_id(), "media_id": audio, "track": 0, "start_ms": 0}
    error = assert_error(
        edit(api, headers, project, "video.clip_add", parameters), 422, "media_not_a_video"
    )
    assert "audio track" in error["message"]
    music = add_clip(api, headers, project, audio, track=8)
    sound_of_video = add_clip(api, headers, project, video, track=9)
    state = video_state(api, headers, project)
    kinds = {clip["clip_id"]: clip["media_kind"] for clip in state["clips"]}
    assert kinds == {music: "audio", sound_of_video: "video"}
    # An audio clip cannot be moved to a video track; between audio tracks it can.
    error = assert_error(
        edit(api, headers, project, "video.clip_move", {"clip_id": music, "track": 2}),
        422,
        "audio_on_video_track",
    )
    assert error["details"][0]["location"] == ["body", "parameters", "track"]
    edit_ok(api, headers, project, "video.clip_move", {"clip_id": music, "track": 15})
    assert clips_by_id(video_state(api, headers, project))[music]["track"] == 15


def test_images_are_refused_on_audio_tracks(api, headers, project, make_media, owner):  # noqa: F811
    image = make_media(owner, content_type="image/png")
    parameters = {"clip_id": new_id(), "media_id": image, "track": 8, "start_ms": 0}
    assert_error(
        edit(api, headers, project, "video.clip_add", parameters), 422, "media_not_a_video"
    )


def test_track_settings_replay_and_undo(api, headers, project):  # noqa: F811
    edit_ok(api, headers, project, "video.track_set", {"track": 8, "gain_db": -12.0})
    edit_ok(api, headers, project, "video.track_set", {"track": 8, "muted": True})
    edit_ok(api, headers, project, "video.track_set", {"track": 1, "hidden": True})
    tracks = video_state(api, headers, project)["tracks"]
    assert len(tracks) == 16
    assert tracks[8] == {
        "track": 8,
        "kind": "audio",
        "gain_db": -12.0,
        "muted": True,
        "hidden": False,
    }
    assert tracks[1]["hidden"] is True and tracks[1]["kind"] == "video"
    history(api, headers, project, "undo")
    assert video_state(api, headers, project)["tracks"][1]["hidden"] is False


@pytest.mark.parametrize(
    ("type", "parameters"),
    [
        ("video.track_set", {"track": 3}),
        ("video.track_set", {"track": 16, "muted": True}),
        ("video.track_set", {"track": 0, "gain_db": 13}),
        ("video.clip_transition", {"clip_id": "x", "edge": "in", "kind": "fade"}),
        ("video.clip_transition", {"edge": "in", "kind": "fade", "duration_ms": 500}),
        (
            "video.clip_transition",
            {"clip_id": new_id(), "edge": "middle", "kind": "fade", "duration_ms": 5},
        ),
        (
            "video.clip_transition",
            {"clip_id": new_id(), "edge": "in", "kind": "wipe", "duration_ms": 5},
        ),
        (
            "video.clip_transition",
            {"clip_id": new_id(), "edge": "in", "kind": "fade", "duration_ms": 10_001},
        ),
        ("video.clip_transition", {"clip_id": new_id(), "edge": "in", "kind": "fade"}),
        ("video.clip_effects", {"clip_id": new_id()}),
        ("video.clip_effects", {"clip_id": new_id(), "brightness": 101}),
        ("video.clip_effects", {"clip_id": new_id(), "contrast": 1.5}),
        ("video.clip_keyframes", {"clip_id": new_id(), "property": "rotation", "keyframes": []}),
        (
            "video.clip_keyframes",
            {"clip_id": new_id(), "property": "opacity", "keyframes": [{"at_ms": 0, "value": 1.5}]},
        ),
        (
            "video.clip_keyframes",
            {
                "clip_id": new_id(),
                "property": "scale",
                "keyframes": [{"at_ms": 10, "value": 1}, {"at_ms": 10, "value": 2}],
            },
        ),
        (
            "video.clip_keyframes",
            {
                "clip_id": new_id(),
                "property": "x",
                "keyframes": [{"at_ms": 0, "value": 0, "easing": "bounce"}],
            },
        ),
        ("video.text_add", {"text_id": new_id(), "start_ms": 0, "duration_ms": 0, "text": "Hi"}),
        ("video.text_add", {"text_id": new_id(), "start_ms": 0, "duration_ms": 10, "text": "  "}),
        (
            "video.text_add",
            {"text_id": new_id(), "start_ms": 0, "duration_ms": 10, "text": "x" * 1001},
        ),
        (
            "video.text_add",
            {"text_id": new_id(), "start_ms": 0, "duration_ms": 10, "text": "a", "color": "red"},
        ),
        (
            "video.text_add",
            {"text_id": new_id(), "start_ms": 0, "duration_ms": 10, "text": "a", "x": 1.5},
        ),
        (
            "video.text_add",
            {"text_id": new_id(), "start_ms": 0, "duration_ms": 10, "text": "a", "kind": "credits"},
        ),
        ("video.text_update", {"text_id": new_id()}),
        ("video.text_update", {"text_id": new_id(), "x": None}),
        ("video.subtitles_import", {"items": []}),
        (
            "video.subtitles_import",
            {
                "items": [
                    {
                        "text_id": "00000000-0000-4000-8000-000000000001",
                        "start_ms": 0,
                        "duration_ms": 5,
                        "text": "a",
                    },
                    {
                        "text_id": "00000000-0000-4000-8000-000000000001",
                        "start_ms": 9,
                        "duration_ms": 5,
                        "text": "b",
                    },
                ]
            },
        ),
    ],
)
def test_invalid_parameters_are_refused(api, headers, project, type, parameters):  # noqa: F811
    assert_error(edit(api, headers, project, type, parameters), 422, "invalid_operation_parameters")
    assert head(api, headers, project) == 0


# --- Transitions, effects, keyframes -----------------------------------------


def test_transitions_and_effects_replay(api, headers, project, video):  # noqa: F811
    clip = add_clip(api, headers, project, video, out_ms=10_000)
    edit_ok(
        api,
        headers,
        project,
        "video.clip_transition",
        {"clip_id": clip, "edge": "in", "kind": "fade", "duration_ms": 800},
    )
    edit_ok(
        api,
        headers,
        project,
        "video.clip_transition",
        {"clip_id": clip, "edge": "out", "kind": "crossfade", "duration_ms": 1_200},
    )
    edit_ok(api, headers, project, "video.clip_effects", {"clip_id": clip, "brightness": 20})
    edit_ok(
        api,
        headers,
        project,
        "video.clip_effects",
        {"clip_id": clip, "saturation": -100, "temperature": 35},
    )
    state = clips_by_id(video_state(api, headers, project))[clip]
    assert state["transition_in"] == {"kind": "fade", "duration_ms": 800}
    assert state["transition_out"] == {"kind": "crossfade", "duration_ms": 1_200}
    assert state["effects"] == {
        "brightness": 20,
        "contrast": 0,
        "saturation": -100,
        "temperature": 35,
    }
    edit_ok(
        api,
        headers,
        project,
        "video.clip_transition",
        {"clip_id": clip, "edge": "in", "kind": "none"},
    )
    assert clips_by_id(video_state(api, headers, project))[clip]["transition_in"] is None


def test_operations_on_an_unknown_clip_are_refused(api, headers, project):  # noqa: F811
    for type, parameters in [
        ("video.clip_transition", {"edge": "in", "kind": "fade", "duration_ms": 5}),
        ("video.clip_effects", {"contrast": 5}),
        ("video.clip_keyframes", {"property": "opacity", "keyframes": []}),
    ]:
        response = edit(api, headers, project, type, {"clip_id": new_id(), **parameters})
        assert_error(response, 422, "clip_not_found")


def test_keyframes_replace_a_property_and_split_keeps_the_animation(api, headers, project, video):  # noqa: F811
    clip = add_clip(api, headers, project, video, in_ms=1_000, out_ms=11_000)
    keyframes = [
        {"at_ms": 0, "value": 0.0},
        {"at_ms": 4_000, "value": 1.0, "easing": "ease"},
        {"at_ms": 8_000, "value": 0.5},
    ]
    edit_ok(
        api,
        headers,
        project,
        "video.clip_keyframes",
        {"clip_id": clip, "property": "opacity", "keyframes": keyframes},
    )
    edit_ok(
        api,
        headers,
        project,
        "video.clip_transition",
        {"clip_id": clip, "edge": "in", "kind": "fade", "duration_ms": 500},
    )
    edit_ok(
        api,
        headers,
        project,
        "video.clip_transition",
        {"clip_id": clip, "edge": "out", "kind": "fade", "duration_ms": 500},
    )
    after = new_id()
    # Cut 2 s after the clip's start (source point 3 000 ms): halfway up the linear ramp.
    edit_ok(
        api,
        headers,
        project,
        "video.clip_split",
        {"clip_id": clip, "at_ms": 3_000, "new_clip_id": after},
    )
    clips = clips_by_id(video_state(api, headers, project))
    assert clips[clip]["keyframes"]["opacity"] == [
        {"at_ms": 0, "value": 0.0, "easing": "linear"},
        {"at_ms": 2_000, "value": 0.5, "easing": "linear"},
    ]
    assert clips[after]["keyframes"]["opacity"] == [
        {"at_ms": 0, "value": 0.5, "easing": "linear"},
        {"at_ms": 2_000, "value": 1.0, "easing": "ease"},
        {"at_ms": 6_000, "value": 0.5, "easing": "linear"},
    ]
    assert clips[clip]["transition_in"] is not None and clips[clip]["transition_out"] is None
    assert clips[after]["transition_in"] is None and clips[after]["transition_out"] is not None
    # An empty list clears the property.
    edit_ok(
        api,
        headers,
        project,
        "video.clip_keyframes",
        {"clip_id": after, "property": "opacity", "keyframes": []},
    )
    assert clips_by_id(video_state(api, headers, project))[after]["keyframes"]["opacity"] == []


# --- Text layers and subtitles -----------------------------------------------


def test_text_layers_take_the_defaults_of_their_kind(api, headers, project):  # noqa: F811
    title, subtitle = new_id(), new_id()
    edit_ok(
        api,
        headers,
        project,
        "video.text_add",
        {"text_id": title, "start_ms": 1_000, "duration_ms": 3_000, "text": "Lisbon", "size": 96},
    )
    edit_ok(
        api,
        headers,
        project,
        "video.text_add",
        {
            "text_id": subtitle,
            "kind": "subtitle",
            "start_ms": 0,
            "duration_ms": 2_000,
            "text": "Hello\nthere",
        },
    )
    state = video_state(api, headers, project)
    texts = {text["text_id"]: text for text in state["texts"]}
    assert [text["text_id"] for text in state["texts"]] == [subtitle, title]
    assert texts[title] == {
        "text_id": title,
        "kind": "title",
        "start_ms": 1_000,
        "duration_ms": 3_000,
        "end_ms": 4_000,
        "text": "Lisbon",
        "x": 0.5,
        "y": 0.5,
        "size": 96,
        "color": "#FFFFFF",
        "background": None,
        "align": "center",
        "bold": True,
        "italic": False,
    }
    assert texts[subtitle]["y"] == 0.88 and texts[subtitle]["background"] == "#000000A6"
    assert state["duration_ms"] == 4_000  # texts count in the length of the timeline

    edit_ok(
        api,
        headers,
        project,
        "video.text_update",
        {
            "text_id": title,
            "text": "Porto",
            "x": 0.25,
            "background": "#00000080",
            "start_ms": 5_000,
        },
    )
    edit_ok(api, headers, project, "video.text_update", {"text_id": subtitle, "background": None})
    texts = {text["text_id"]: text for text in video_state(api, headers, project)["texts"]}
    assert (texts[title]["text"], texts[title]["x"], texts[title]["end_ms"]) == (
        "Porto",
        0.25,
        8_000,
    )
    assert texts[title]["background"] == "#00000080"
    assert texts[subtitle]["background"] is None

    again = {"text_id": title, "start_ms": 0, "duration_ms": 10, "text": "dup"}
    assert_error(edit(api, headers, project, "video.text_add", again), 422, "text_already_exists")
    edit_ok(api, headers, project, "video.text_remove", {"text_id": title})
    assert_error(
        edit(api, headers, project, "video.text_remove", {"text_id": title}), 422, "text_not_found"
    )
    assert_error(
        edit(api, headers, project, "video.text_update", {"text_id": new_id(), "text": "x"}),
        422,
        "text_not_found",
    )


def _items(count, offset=0):
    return [
        {
            "text_id": new_id(),
            "start_ms": (offset + i) * 2_000,
            "duration_ms": 1_500,
            "text": f"Line {i}",
        }
        for i in range(count)
    ]


def test_subtitle_import_is_one_undoable_step_and_replace_keeps_titles(api, headers, project):  # noqa: F811
    title = new_id()
    edit_ok(
        api,
        headers,
        project,
        "video.text_add",
        {"text_id": title, "start_ms": 0, "duration_ms": 1_000, "text": "Title"},
    )
    first = _items(3)
    edit_ok(api, headers, project, "video.subtitles_import", {"items": first})
    state = video_state(api, headers, project)
    assert [t["kind"] for t in state["texts"]].count("subtitle") == 3
    assert state["duration_ms"] == 5_500

    # The same ids again are refused (nothing changes).
    response = edit(api, headers, project, "video.subtitles_import", {"items": first[:1]})
    assert_error(response, 422, "text_already_exists")

    # Replace removes the subtitles, keeps the title; the old ids may be reused then.
    edit_ok(api, headers, project, "video.subtitles_import", {"items": first[:1], "replace": True})
    texts = video_state(api, headers, project)["texts"]
    assert sorted(t["kind"] for t in texts) == ["subtitle", "title"]

    history(api, headers, project, "undo")
    texts = video_state(api, headers, project)["texts"]
    assert len(texts) == 4

    edit_ok(api, headers, project, "video.subtitles_import", {"items": [], "replace": True})
    assert [t["text_id"] for t in video_state(api, headers, project)["texts"]] == [title]


def test_import_is_limited_per_operation(api, headers, project):  # noqa: F811
    response = edit(api, headers, project, "video.subtitles_import", {"items": _items(501)})
    assert response.status_code == 422


def test_other_project_kinds_have_no_video_state(api, headers):  # noqa: F811
    photo = create_project(api, headers, kind="photo")
    response = api.get(f"/api/v1/projects/{photo['id']}/video-state", headers=headers)
    assert_error(response, 409, "not_a_video_project")


def _lut(size):
    import base64

    step = 255 / (size - 1)
    raw = bytearray()
    for b in range(size):
        for g in range(size):
            for r in range(size):
                raw += bytes((round(r * step), round(g * step), round(b * step)))
    return base64.b64encode(bytes(raw)).decode()


def test_clip_look_sets_a_lut_and_intensity_and_split_keeps_it(api, headers, project, video):  # noqa: F811
    clip = add_clip(api, headers, project, video, out_ms=10_000)
    assert clips_by_id(video_state(api, headers, project))[clip]["look"] == {
        "name": None,
        "size": 0,
        "data": None,
        "intensity": 100,
    }
    table = _lut(3)
    edit_ok(
        api,
        headers,
        project,
        "video.clip_look",
        {"clip_id": clip, "lut": {"name": "Warm", "size": 3, "data": table}},
    )
    edit_ok(api, headers, project, "video.clip_look", {"clip_id": clip, "intensity": 55})
    second = new_id()
    edit_ok(
        api,
        headers,
        project,
        "video.clip_split",
        {"clip_id": clip, "at_ms": 4_000, "new_clip_id": second},
    )
    clips = clips_by_id(video_state(api, headers, project))
    for clip_id in (clip, second):
        assert clips[clip_id]["look"] == {"name": "Warm", "size": 3, "data": table, "intensity": 55}
    edit_ok(api, headers, project, "video.clip_look", {"clip_id": second, "lut": None})
    assert clips_by_id(video_state(api, headers, project))[second]["look"]["data"] is None
    history(api, headers, project, "undo")
    assert clips_by_id(video_state(api, headers, project))[second]["look"]["name"] == "Warm"


@pytest.mark.parametrize(
    "parameters",
    [
        {},
        {"intensity": 101},
        {"lut": {"name": "x", "size": 3, "data": "AAAA"}},
        {"lut": {"name": "x", "size": 30, "data": "AAAA"}},
    ],
)
def test_invalid_clip_look_is_refused(api, headers, project, video, parameters):  # noqa: F811
    clip = add_clip(api, headers, project, video, out_ms=10_000)
    response = edit(api, headers, project, "video.clip_look", {"clip_id": clip, **parameters})
    assert_error(response, 422, "invalid_operation_parameters")
