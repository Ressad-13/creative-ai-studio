"""Colour grading: photo.grade (colour wheels) and photo.lut (3D lookup table)."""

from __future__ import annotations

import base64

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


def identity_lut(size: int) -> str:
    """Base64 of an identity table, red index fastest."""
    step = 255 / (size - 1)
    raw = bytearray()
    for b in range(size):
        for g in range(size):
            for r in range(size):
                raw += bytes((round(r * step), round(g * step), round(b * step)))
    return base64.b64encode(bytes(raw)).decode()


@pytest.mark.parametrize(
    "parameters",
    [
        {"shadows": {"hue": 200.0, "amount": 30.0}},
        {"highlights": {"luminance": -10.0}, "balance": 25.0},
        {"midtones": {"hue": 0.0, "amount": 0.0, "luminance": 0.0}},
        {"balance": -100.0},
    ],
)
def test_valid_grade_is_stored(api, headers, project, parameters):
    assert edit_ok(api, headers, project, "photo.grade", parameters)["parameters"] == parameters


@pytest.mark.parametrize(
    ("type", "parameters", "location"),
    [
        ("photo.grade", {}, []),
        ("photo.grade", {"shadows": {}}, ["shadows"]),
        ("photo.grade", {"shadows": {"hue": 361}}, ["shadows", "hue"]),
        ("photo.grade", {"midtones": {"amount": -1}}, ["midtones", "amount"]),
        ("photo.grade", {"balance": 101}, ["balance"]),
        ("photo.grade", {"lift": {"hue": 10}}, ["lift"]),
        ("photo.lut", {}, []),
        ("photo.lut", {"intensity": 101}, ["intensity"]),
        ("photo.lut", {"lut": {"name": "x", "size": 18, "data": "AAAA"}}, ["lut", "size"]),
        ("photo.lut", {"lut": {"name": "x", "size": 2, "data": "AAAA"}}, ["lut"]),
        ("photo.lut", {"lut": {"name": "x", "size": 2, "data": "not base64!"}}, ["lut"]),
        ("photo.lut", {"lut": {"name": "", "size": 2, "data": identity_lut(2)}}, ["lut", "name"]),
    ],
)
def test_invalid_grade_parameters_answer_422(api, headers, project, type, parameters, location):
    error = assert_error(
        edit(api, headers, project, type, parameters), 422, "invalid_operation_parameters"
    )
    assert [d["location"][2:] for d in error["details"]][0][: len(location)] == location
    assert head(api, headers, project) == 0


def test_neutral_state_has_no_grade_and_no_lut(api, headers, project):
    state = photo_state(api, headers, project)
    wheel = {"hue": 0, "amount": 0, "luminance": 0}
    assert state["grade"] == {
        "shadows": wheel,
        "midtones": wheel,
        "highlights": wheel,
        "balance": 0,
    }
    assert state["lut"] == {"name": None, "size": 0, "data": None, "intensity": 100}


def test_grade_and_lut_replay_per_field_and_follow_undo(api, headers, project):
    edit_ok(api, headers, project, "photo.grade", {"shadows": {"hue": 210, "amount": 40}})
    edit_ok(api, headers, project, "photo.grade", {"shadows": {"amount": 20}, "balance": 10})
    table = identity_lut(17)
    edit_ok(
        api, headers, project, "photo.lut", {"lut": {"name": "Neutral", "size": 17, "data": table}}
    )
    edit_ok(api, headers, project, "photo.lut", {"intensity": 60})

    state = photo_state(api, headers, project)
    assert state["grade"]["shadows"] == {"hue": 210, "amount": 20, "luminance": 0}
    assert state["grade"]["balance"] == 10
    assert state["lut"] == {"name": "Neutral", "size": 17, "data": table, "intensity": 60}

    edit_ok(api, headers, project, "photo.lut", {"lut": None})
    state = photo_state(api, headers, project)
    assert state["lut"] == {"name": None, "size": 0, "data": None, "intensity": 60}
    history(api, headers, project, "undo")
    assert photo_state(api, headers, project)["lut"]["name"] == "Neutral"
    history(api, headers, project, "undo")
    history(api, headers, project, "undo")
    assert photo_state(api, headers, project)["lut"]["data"] is None


def test_catalog_publishes_the_grade_types(api, headers):
    response = api.get("/api/v1/projects/operation-types", headers=headers)
    types = {entry["type"]: entry for entry in response.json()["types"]}
    assert set(types["photo.grade"]["parameters_schema"]["properties"]) == {
        "shadows",
        "midtones",
        "highlights",
        "balance",
    }
    assert "photo.lut" in types
