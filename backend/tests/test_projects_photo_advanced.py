"""Advanced photo adjustments: photo.curves, photo.levels, photo.hsl, photo.detail,
photo.vignette (validation, normalization, replay, undo/redo, catalog)."""

from __future__ import annotations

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


@pytest.mark.parametrize(
    ("type", "parameters", "stored"),
    [
        ("photo.curves", {"rgb": [[0, 0], [128, 150], [255, 255]]}, None),
        ("photo.curves", {"red": [[0, 10], [255, 240]], "blue": [[0, 0], [255, 255]]}, None),
        (
            "photo.curves",
            {"green": [[i * 17, 255 - i * 17] for i in range(16)]},
            None,
        ),
        ("photo.levels", {"black": 10, "white": 245, "gamma": 1.2}, None),
        (
            "photo.levels",
            {"black": 0, "white": 1, "gamma": 9.99, "output_black": 20, "output_white": 200},
            None,
        ),
        (
            "photo.levels",
            {"black": 5, "white": 250, "gamma": 1},
            {"black": 5, "white": 250, "gamma": 1.0},
        ),
        ("photo.hsl", {"red": {"hue": 10}}, {"red": {"hue": 10.0}}),
        (
            "photo.hsl",
            {"blue": {"saturation": -100.0, "luminance": 100.0}, "aqua": {"hue": -5.5}},
            None,
        ),
        ("photo.detail", {"sharpness": 40}, {"sharpness": 40.0}),
        ("photo.detail", {"clarity": -100.0, "sharpness": 0.0}, None),
        ("photo.vignette", {"amount": -30.0}, None),
        ("photo.vignette", {"midpoint": 0.0, "feather": 100.0, "roundness": 50.0}, None),
    ],
)
def test_valid_advanced_operations_are_stored_normalized(
    api, headers, project, type, parameters, stored
):
    operation = edit_ok(api, headers, project, type, parameters)
    assert operation["parameters"] == (stored if stored is not None else parameters)


@pytest.mark.parametrize(
    ("type", "parameters", "location"),
    [
        ("photo.curves", {}, []),
        ("photo.curves", {"rgb": [[0, 0]]}, ["rgb"]),
        ("photo.curves", {"rgb": [[0, 0], [0, 10]]}, ["rgb"]),
        ("photo.curves", {"rgb": [[10, 0], [5, 10]]}, ["rgb"]),
        ("photo.curves", {"rgb": [[0, 0], [256, 10]]}, ["rgb"]),
        ("photo.curves", {"rgb": [[0, 0], [255, 1.5]]}, ["rgb"]),
        ("photo.curves", {"rgb": [[0, 0, 0], [255, 255]]}, ["rgb"]),
        ("photo.curves", {"rgb": [[i, i] for i in range(17)]}, ["rgb"]),
        ("photo.curves", {"alpha": [[0, 0], [255, 255]]}, ["alpha"]),
        ("photo.levels", {"black": 10, "white": 10, "gamma": 1}, []),
        ("photo.levels", {"black": 10, "white": 200}, ["gamma"]),
        ("photo.levels", {"black": 0, "white": 255, "gamma": 0.05}, ["gamma"]),
        (
            "photo.levels",
            {"black": 0, "white": 255, "gamma": 1, "output_white": 300},
            ["output_white"],
        ),
        ("photo.levels", {"black": 0.5, "white": 255, "gamma": 1}, ["black"]),
        ("photo.hsl", {}, []),
        ("photo.hsl", {"red": {}}, ["red"]),
        ("photo.hsl", {"red": {"hue": 101}}, ["red", "hue"]),
        ("photo.hsl", {"pink": {"hue": 1}}, ["pink"]),
        ("photo.hsl", {"red": {"value": 1}}, ["red", "value"]),
        ("photo.detail", {}, []),
        ("photo.detail", {"sharpness": -1}, ["sharpness"]),
        ("photo.detail", {"clarity": 101}, ["clarity"]),
        ("photo.vignette", {}, []),
        ("photo.vignette", {"amount": -101}, ["amount"]),
        ("photo.vignette", {"feather": 100.5}, ["feather"]),
        ("photo.vignette", {"roundness": True}, ["roundness"]),
    ],
)
def test_invalid_advanced_parameters_answer_422(api, headers, project, type, parameters, location):
    error = assert_error(
        edit(api, headers, project, type, parameters), 422, "invalid_operation_parameters"
    )
    assert error["details"]
    assert [d["location"][2:] for d in error["details"]][0][: len(location)] == location
    assert head(api, headers, project) == 0


def test_advanced_state_replays_absolute_values(api, headers, project):
    edit_ok(api, headers, project, "photo.curves", {"rgb": [[0, 0], [128, 160], [255, 255]]})
    edit_ok(api, headers, project, "photo.curves", {"red": [[0, 20], [255, 255]]})
    edit_ok(
        api,
        headers,
        project,
        "photo.levels",
        {"black": 10, "white": 240, "gamma": 1.5, "output_black": 5},
    )
    # New levels replace the whole setting: output_black goes back to its default.
    edit_ok(api, headers, project, "photo.levels", {"black": 12, "white": 230, "gamma": 0.8})
    edit_ok(api, headers, project, "photo.hsl", {"red": {"hue": 10, "saturation": 20}})
    edit_ok(
        api, headers, project, "photo.hsl", {"red": {"saturation": -5}, "blue": {"luminance": 30}}
    )
    edit_ok(api, headers, project, "photo.detail", {"sharpness": 50})
    edit_ok(api, headers, project, "photo.detail", {"clarity": 25})
    edit_ok(api, headers, project, "photo.vignette", {"amount": -40, "feather": 70})

    state = photo_state(api, headers, project)
    assert state["curves"]["rgb"] == [[0, 0], [128, 160], [255, 255]]
    assert state["curves"]["red"] == [[0, 20], [255, 255]]
    assert state["curves"]["green"] == [[0, 0], [255, 255]]
    assert state["levels"] == {
        "black": 12,
        "white": 230,
        "gamma": 0.8,
        "output_black": 0,
        "output_white": 255,
    }
    assert state["hsl"]["red"] == {"hue": 10, "saturation": -5, "luminance": 0}
    assert state["hsl"]["blue"] == {"hue": 0, "saturation": 0, "luminance": 30}
    assert state["hsl"]["green"] == {"hue": 0, "saturation": 0, "luminance": 0}
    assert state["detail"] == {"sharpness": 50, "clarity": 25}
    assert state["vignette"] == {"amount": -40, "midpoint": 50, "feather": 70, "roundness": 0}
    assert state["applied_sequences"] == list(range(1, 10))


def test_advanced_state_follows_undo_and_redo(api, headers, project):
    edit_ok(api, headers, project, "photo.hsl", {"green": {"hue": 30}})
    edit_ok(api, headers, project, "photo.hsl", {"green": {"hue": -30}})
    edit_ok(api, headers, project, "photo.curves", {"blue": [[0, 0], [100, 50], [255, 255]]})
    history(api, headers, project, "undo")
    state = photo_state(api, headers, project)
    assert state["curves"]["blue"] == [[0, 0], [255, 255]]
    assert state["hsl"]["green"]["hue"] == -30
    history(api, headers, project, "undo")
    assert photo_state(api, headers, project)["hsl"]["green"]["hue"] == 30
    history(api, headers, project, "redo")
    assert photo_state(api, headers, project)["hsl"]["green"]["hue"] == -30


def test_catalog_publishes_the_advanced_types(api, headers):
    response = api.get("/api/v1/projects/operation-types", headers=headers)
    assert response.status_code == 200, response.text
    types = {entry["type"]: entry for entry in response.json()["types"]}
    for name in ("photo.curves", "photo.levels", "photo.hsl", "photo.detail", "photo.vignette"):
        assert name in types
        assert types[name]["parameters_schema"]["additionalProperties"] is False
    hsl = types["photo.hsl"]["parameters_schema"]
    assert hsl["minProperties"] == 1
    assert set(hsl["properties"]) == {
        "red",
        "orange",
        "yellow",
        "green",
        "aqua",
        "blue",
        "purple",
        "magenta",
    }
    levels = types["photo.levels"]["parameters_schema"]
    assert set(levels["required"]) == {"black", "white", "gamma"}
    # Nested hue ranges: no invalid null default either.
    for prop in hsl["$defs"]["HslRange"]["properties"].values():
        assert "default" not in prop
