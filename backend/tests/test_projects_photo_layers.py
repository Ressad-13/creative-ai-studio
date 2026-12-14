"""Photo adjustment layers and masks: photo.layer_add/update/remove/move,
photo.layer_mask, photo.mask_stroke (validation, checks against the head,
replay, undo/redo)."""

from __future__ import annotations

import uuid

import pytest

from tests.test_projects_photo import edit, edit_ok, head, history, photo_state
from tests.test_projects_support import assert_error, create_project


@pytest.fixture
def owner(user_factory):
    return user_factory()


@pytest.fixture
def headers(owner, auth_headers):
    return auth_headers(owner)


@pytest.fixture
def project(api, headers):
    return create_project(api, headers)


def add_layer(api, headers, project, name="Sky"):
    layer_id = str(uuid.uuid4())
    edit_ok(api, headers, project, "photo.layer_add", {"layer_id": layer_id, "name": name})
    return layer_id


def stroke(layer_id, **extra):
    return {
        "layer_id": layer_id,
        "mode": "paint",
        "size": 0.05,
        "hardness": 0.5,
        "flow": 1.0,
        "points": [[0.1, 0.1], [0.2, 0.25]],
        **extra,
    }


def test_layers_lifecycle_and_state(api, headers, project):
    sky = add_layer(api, headers, project, "  Sky ")
    ground = add_layer(api, headers, project, "Ground")
    edit_ok(
        api,
        headers,
        project,
        "photo.layer_update",
        {"layer_id": sky, "adjust": {"exposure": -1, "saturation": 20}, "opacity": 0.5},
    )
    edit_ok(
        api, headers, project, "photo.layer_update", {"layer_id": sky, "adjust": {"exposure": -0.5}}
    )
    edit_ok(
        api,
        headers,
        project,
        "photo.layer_mask",
        {
            "layer_id": sky,
            "kind": "linear",
            "linear": {"x1": 0.5, "y1": 0, "x2": 0.5, "y2": 0.6},
        },
    )
    edit_ok(
        api,
        headers,
        project,
        "photo.layer_mask",
        {"layer_id": ground, "kind": "brush", "invert": True},
    )
    edit_ok(api, headers, project, "photo.mask_stroke", stroke(ground))
    edit_ok(
        api,
        headers,
        project,
        "photo.mask_stroke",
        stroke(ground, mode="erase", points=[[0.5, 0.5]]),
    )
    edit_ok(api, headers, project, "photo.layer_move", {"layer_id": ground, "index": 0})

    layers = photo_state(api, headers, project)["layers"]
    assert [layer["name"] for layer in layers] == ["Ground", "Sky"]
    ground_state, sky_state = layers
    assert sky_state["id"] == sky and sky_state["opacity"] == 0.5 and sky_state["visible"] is True
    assert sky_state["adjust"]["exposure"] == -0.5 and sky_state["adjust"]["saturation"] == 20
    assert sky_state["mask"] == {
        "kind": "linear",
        "invert": False,
        "linear": {"x1": 0.5, "y1": 0, "x2": 0.5, "y2": 0.6},
        "radial": None,
        "strokes": [],
    }
    assert ground_state["mask"]["invert"] is True
    assert [s["mode"] for s in ground_state["mask"]["strokes"]] == ["paint", "erase"]
    assert ground_state["mask"]["strokes"][0]["points"] == [[0.1, 0.1], [0.2, 0.25]]

    # A new mask replaces the old one, strokes included.
    edit_ok(
        api,
        headers,
        project,
        "photo.layer_mask",
        {
            "layer_id": ground,
            "kind": "radial",
            "radial": {"cx": 0.5, "cy": 0.5, "rx": 0.3, "ry": 0.2},
        },
    )
    edit_ok(api, headers, project, "photo.layer_remove", {"layer_id": sky})
    layers = photo_state(api, headers, project)["layers"]
    assert [layer["id"] for layer in layers] == [ground]
    assert layers[0]["mask"]["strokes"] == [] and layers[0]["mask"]["radial"]["feather"] == 50


@pytest.mark.parametrize(
    ("type", "parameters", "location"),
    [
        ("photo.layer_add", {"layer_id": "x", "name": "a"}, ["layer_id"]),
        ("photo.layer_add", {"layer_id": str(uuid.uuid4()), "name": "  "}, ["name"]),
        ("photo.layer_add", {"layer_id": str(uuid.uuid4()), "name": "a" * 61}, ["name"]),
        ("photo.layer_update", {"layer_id": str(uuid.uuid4())}, []),
        ("photo.layer_update", {"layer_id": str(uuid.uuid4()), "opacity": 1.5}, ["opacity"]),
        ("photo.layer_update", {"layer_id": str(uuid.uuid4()), "adjust": {}}, ["adjust"]),
        (
            "photo.layer_update",
            {"layer_id": str(uuid.uuid4()), "adjust": {"clarity": 1}},
            ["adjust"],
        ),
        ("photo.layer_move", {"layer_id": str(uuid.uuid4()), "index": 8}, ["index"]),
        ("photo.layer_mask", {"layer_id": str(uuid.uuid4()), "kind": "linear"}, []),
        ("photo.layer_mask", {"layer_id": str(uuid.uuid4()), "kind": "lasso"}, ["kind"]),
        (
            "photo.layer_mask",
            {
                "layer_id": str(uuid.uuid4()),
                "kind": "full",
                "radial": {"cx": 0, "cy": 0, "rx": 1, "ry": 1},
            },
            [],
        ),
        (
            "photo.layer_mask",
            {
                "layer_id": str(uuid.uuid4()),
                "kind": "linear",
                "linear": {"x1": 0, "y1": 0, "x2": 0, "y2": 0},
            },
            ["linear"],
        ),
        (
            "photo.layer_mask",
            {
                "layer_id": str(uuid.uuid4()),
                "kind": "radial",
                "radial": {"cx": 0, "cy": 0, "rx": 0, "ry": 1},
            },
            ["radial", "rx"],
        ),
        ("photo.mask_stroke", {**stroke(str(uuid.uuid4())), "points": []}, ["points"]),
        ("photo.mask_stroke", {**stroke(str(uuid.uuid4())), "points": [[1.5, 0]]}, ["points"]),
        ("photo.mask_stroke", {**stroke(str(uuid.uuid4())), "size": 0}, ["size"]),
        ("photo.mask_stroke", {**stroke(str(uuid.uuid4())), "mode": "smudge"}, ["mode"]),
        (
            "photo.mask_stroke",
            {**stroke(str(uuid.uuid4())), "points": [[0.5, 0.5]] * 2001},
            ["points"],
        ),
    ],
)
def test_invalid_layer_parameters(api, headers, project, type, parameters, location):
    error = assert_error(
        edit(api, headers, project, type, parameters), 422, "invalid_operation_parameters"
    )
    assert [d["location"][2:] for d in error["details"]][0][: len(location)] == location


def test_layer_operations_are_checked_against_the_head(api, headers, project):
    missing = str(uuid.uuid4())
    for type, parameters in [
        ("photo.layer_update", {"layer_id": missing, "visible": False}),
        ("photo.layer_remove", {"layer_id": missing}),
        ("photo.layer_move", {"layer_id": missing, "index": 0}),
        ("photo.layer_mask", {"layer_id": missing, "kind": "full"}),
        ("photo.mask_stroke", stroke(missing)),
    ]:
        error = assert_error(edit(api, headers, project, type, parameters), 422, "layer_not_found")
        assert error["details"][0]["location"] == ["body", "parameters", "layer_id"]
    layer = add_layer(api, headers, project)
    response = edit(api, headers, project, "photo.layer_add", {"layer_id": layer, "name": "again"})
    assert_error(response, 422, "layer_exists")
    # Strokes need a brush mask.
    assert_error(
        edit(api, headers, project, "photo.mask_stroke", stroke(layer)), 422, "mask_not_brush"
    )
    for index in range(7):
        add_layer(api, headers, project, f"L{index}")
    response = edit(
        api, headers, project, "photo.layer_add", {"layer_id": str(uuid.uuid4()), "name": "9th"}
    )
    assert_error(response, 422, "too_many_layers")
    assert len(photo_state(api, headers, project)["layers"]) == 8


def test_layers_follow_undo_and_redo(api, headers, project):
    layer = add_layer(api, headers, project)
    edit_ok(api, headers, project, "photo.layer_mask", {"layer_id": layer, "kind": "brush"})
    edit_ok(api, headers, project, "photo.mask_stroke", stroke(layer))
    edit_ok(api, headers, project, "photo.mask_stroke", stroke(layer, mode="erase"))
    history(api, headers, project, "undo")
    assert [
        s["mode"] for s in photo_state(api, headers, project)["layers"][0]["mask"]["strokes"]
    ] == ["paint"]
    history(api, headers, project, "redo")
    assert len(photo_state(api, headers, project)["layers"][0]["mask"]["strokes"]) == 2
    for _ in range(4):
        history(api, headers, project, "undo")
    state = photo_state(api, headers, project)
    assert state["layers"] == []
    assert head(api, headers, project) == 10
