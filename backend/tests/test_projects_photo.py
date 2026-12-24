"""Photo operation registry (validated parameters) and GET /projects/{id}/photo-state."""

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
    return create_project(api, headers)


@pytest.fixture
def make_media(db_session):
    def make(user, *, content_type="image/jpeg", status="ready") -> str:
        media = Media(
            owner_id=user.id,
            filename="photo.jpg",
            content_type=content_type,
            size_bytes=10,
            checksum_sha256="0" * 64,
            status=status,
            storage_key=f"test/{uuid.uuid4()}",
        )
        db_session.add(media)
        db_session.commit()
        return str(media.id)

    return make


def head(api, headers, project):
    return api.get(f"{BASE}/{project['id']}", headers=headers).json()["head_sequence"]


def edit(api, headers, project, type, parameters):
    return append(
        api,
        headers,
        project["id"],
        head(api, headers, project),
        type=type,
        parameters=parameters,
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


def photo_state(api, headers, project):
    response = api.get(f"{BASE}/{project['id']}/photo-state", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


# --- Validation --------------------------------------------------------------


@pytest.mark.parametrize(
    ("type", "parameters", "stored"),
    [
        ("photo.adjust", {"exposure": 1}, {"exposure": 1.0}),
        ("photo.adjust", {"contrast": -100, "saturation": 100.0}, None),
        ("photo.adjust", {"temperature": 12.5, "tint": -3, "vibrance": 0}, None),
        ("photo.adjust", {"highlights": 1, "shadows": 2, "whites": 3, "blacks": -4}, None),
        ("photo.crop", {"x": 0, "y": 0, "width": 1, "height": 1}, None),
        (
            "photo.crop",
            {"x": 0.1, "y": 0.2, "width": 0.5, "height": 0.5, "aspect_ratio": "4:3"},
            None,
        ),
        ("photo.crop", {"x": 0.5, "y": 0, "width": 0.5, "height": 1, "aspect_ratio": None}, None),
        ("photo.rotate", {"quarter_turns": 3}, None),
        ("photo.rotate", {"angle": -12.5}, None),
        ("photo.rotate", {"quarter_turns": 0, "angle": 45}, None),
        ("photo.flip", {"horizontal": True}, None),
        ("photo.flip", {"horizontal": False, "vertical": True}, None),
    ],
)
def test_valid_photo_operations_are_stored_normalized(
    api, headers, project, type, parameters, stored
):
    operation = edit_ok(api, headers, project, type, parameters)
    assert operation["type"] == type
    expected = stored if stored is not None else parameters
    assert operation["parameters"] == expected


@pytest.mark.parametrize(
    ("type", "parameters", "location"),
    [
        ("photo.adjust", {}, []),
        ("photo.adjust", {"exposure": 5.5}, ["exposure"]),
        ("photo.adjust", {"exposure": "1"}, ["exposure"]),
        ("photo.adjust", {"contrast": True}, ["contrast"]),
        ("photo.adjust", {"contrast": None}, ["contrast"]),
        ("photo.adjust", {"saturation": -101}, ["saturation"]),
        ("photo.adjust", {"clarity": 10}, ["clarity"]),
        ("photo.crop", {"x": 0, "y": 0, "width": 1}, ["height"]),
        ("photo.crop", {"x": 0.6, "y": 0, "width": 0.5, "height": 1}, []),
        ("photo.crop", {"x": -0.1, "y": 0, "width": 0.5, "height": 1}, ["x"]),
        ("photo.crop", {"x": 0, "y": 0, "width": 0, "height": 1}, ["width"]),
        ("photo.crop", {"x": 0, "y": 0, "width": 1, "height": 1, "aspect_ratio": "4/3"}, None),
        ("photo.crop", {"x": 0, "y": 0, "width": 1, "height": 1, "aspect_ratio": "0:3"}, None),
        ("photo.rotate", {}, []),
        ("photo.rotate", {"quarter_turns": 4}, ["quarter_turns"]),
        ("photo.rotate", {"quarter_turns": 1.5}, ["quarter_turns"]),
        ("photo.rotate", {"angle": 46}, ["angle"]),
        ("photo.flip", {}, []),
        ("photo.flip", {"horizontal": 1}, ["horizontal"]),
        ("photo.flip", {"vertical": "yes"}, ["vertical"]),
        ("photo.source", {}, ["media_id"]),
        ("photo.source", {"media_id": "not-a-uuid"}, ["media_id"]),
        ("photo.source", {"media_id": str(uuid.uuid4()), "extra": 1}, ["extra"]),
    ],
)
def test_invalid_parameters_answer_422_with_details(
    api, headers, project, type, parameters, location
):
    error = assert_error(
        edit(api, headers, project, type, parameters), 422, "invalid_operation_parameters"
    )
    assert type in error["message"]
    assert error["details"], error
    for detail in error["details"]:
        assert detail["location"][:2] == ["body", "parameters"]
        assert detail["message"]
    if location is not None:
        assert [d["location"][2:] for d in error["details"]][0][: len(location)] == location
    assert head(api, headers, project) == 0


def test_unknown_photo_types_are_refused(api, headers, project):
    for type in ("photo.blur", "photo.adjust.extra", "photo.crop_v2"):
        error = assert_error(
            edit(api, headers, project, type, {"x": 1}), 422, "unknown_operation_type"
        )
        assert "photo.adjust" in error["known_types"]
    assert head(api, headers, project) == 0


def test_other_namespaces_and_legacy_types_keep_free_parameters(api, headers, project):
    edit_ok(api, headers, project, "text.trim", {"anything": [1, 2]})
    edit_ok(api, headers, project, "photo.adjust_exposure", {"ev": 0.5, "x": "y"})
    assert head(api, headers, project) == 2


def test_validation_does_not_block_an_idempotent_retry(api, headers, project, make_media, owner):
    media_id = make_media(owner)
    client_id = str(uuid.uuid4())
    body = {"type": "photo.source", "parameters": {"media_id": media_id}, "base_sequence": 0}
    first = api.post(
        f"{BASE}/{project['id']}/operations",
        json={**body, "client_operation_id": client_id},
        headers=headers,
    )
    assert first.status_code == 201
    retry = api.post(
        f"{BASE}/{project['id']}/operations",
        json={**body, "client_operation_id": client_id},
        headers=headers,
    )
    assert retry.status_code == 200 and retry.json() == first.json()


# --- photo.source ------------------------------------------------------------


def test_photo_source_accepts_a_ready_image_of_the_owner(api, headers, project, make_media, owner):
    media_id = make_media(owner, content_type="image/png")
    operation = edit_ok(api, headers, project, "photo.source", {"media_id": media_id.upper()})
    assert operation["parameters"] == {"media_id": media_id}
    assert photo_state(api, headers, project)["source_media_id"] == media_id


@pytest.mark.parametrize(
    ("content_type", "status", "code"),
    [
        ("video/mp4", "ready", "media_not_an_image"),
        ("audio/mpeg", "ready", "media_not_an_image"),
        ("image/jpeg", "pending_upload", "media_not_ready"),
        ("image/jpeg", "processing", "media_not_ready"),
        ("image/jpeg", "failed", "media_not_ready"),
    ],
)
def test_photo_source_refuses_unsuitable_media(
    api, headers, project, make_media, owner, content_type, status, code
):
    media_id = make_media(owner, content_type=content_type, status=status)
    error = assert_error(
        edit(api, headers, project, "photo.source", {"media_id": media_id}), 422, code
    )
    assert error["details"][0]["location"] == ["body", "parameters", "media_id"]


def test_photo_source_with_an_unknown_media(api, headers, project):
    response = edit(api, headers, project, "photo.source", {"media_id": str(uuid.uuid4())})
    assert_error(response, 422, "media_not_found")


# --- Photo state -------------------------------------------------------------


def test_photo_state_of_a_new_project_is_neutral(api, headers, project):
    state = photo_state(api, headers, project)
    assert state == {
        "schema_version": 1,
        "project_id": project["id"],
        "head_sequence": 0,
        "source_media_id": None,
        "adjust": {
            "exposure": 0.0,
            "contrast": 0.0,
            "highlights": 0.0,
            "shadows": 0.0,
            "whites": 0.0,
            "blacks": 0.0,
            "temperature": 0.0,
            "tint": 0.0,
            "vibrance": 0.0,
            "saturation": 0.0,
        },
        "crop": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0, "aspect_ratio": None},
        "rotation": {"quarter_turns": 0, "angle": 0.0},
        "flip": {"horizontal": False, "vertical": False},
        "curves": {name: [[0, 0], [255, 255]] for name in ("rgb", "red", "green", "blue")},
        "levels": {"black": 0, "white": 255, "gamma": 1.0, "output_black": 0, "output_white": 255},
        "hsl": {
            name: {"hue": 0.0, "saturation": 0.0, "luminance": 0.0}
            for name in ("red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta")
        },
        "detail": {"sharpness": 0.0, "clarity": 0.0},
        "vignette": {"amount": 0.0, "midpoint": 50.0, "feather": 50.0, "roundness": 0.0},
        "grade": {
            "shadows": {"hue": 0.0, "amount": 0.0, "luminance": 0.0},
            "midtones": {"hue": 0.0, "amount": 0.0, "luminance": 0.0},
            "highlights": {"hue": 0.0, "amount": 0.0, "luminance": 0.0},
            "balance": 0.0,
        },
        "lut": {"name": None, "size": 0, "data": None, "intensity": 100.0},
        "layers": [],
        "applied_sequences": [],
        "ignored_sequences": [],
    }


def test_photo_state_applies_the_last_value_of_each_field(api, headers, project, make_media, owner):
    first, second = make_media(owner), make_media(owner)
    edit_ok(api, headers, project, "photo.source", {"media_id": first})  # 1
    edit_ok(api, headers, project, "photo.adjust", {"exposure": 1, "contrast": 10})  # 2
    edit_ok(api, headers, project, "text.trim", {"start": 0})  # 3, ignored
    edit_ok(api, headers, project, "photo.adjust", {"exposure": -0.5})  # 4
    edit_ok(
        api,
        headers,
        project,
        "photo.crop",
        {"x": 0.1, "y": 0.1, "width": 0.5, "height": 0.5, "aspect_ratio": "1:1"},
    )  # 5
    edit_ok(api, headers, project, "photo.crop", {"x": 0, "y": 0, "width": 0.8, "height": 1})  # 6
    edit_ok(api, headers, project, "photo.rotate", {"quarter_turns": 1})  # 7
    edit_ok(api, headers, project, "photo.rotate", {"angle": 2.5})  # 8
    edit_ok(api, headers, project, "photo.flip", {"vertical": True})  # 9
    edit_ok(api, headers, project, "photo.source", {"media_id": second})  # 10

    state = photo_state(api, headers, project)
    assert state["head_sequence"] == 10
    assert state["source_media_id"] == second
    assert state["adjust"]["exposure"] == -0.5 and state["adjust"]["contrast"] == 10
    # A new crop replaces the previous one, aspect ratio included.
    assert state["crop"] == {"x": 0, "y": 0, "width": 0.8, "height": 1, "aspect_ratio": None}
    assert state["rotation"] == {"quarter_turns": 1, "angle": 2.5}
    assert state["flip"] == {"horizontal": False, "vertical": True}
    assert state["applied_sequences"] == [1, 2, 4, 5, 6, 7, 8, 9, 10]
    assert state["ignored_sequences"] == [3]


def test_photo_state_follows_undo_redo_and_version_restore(
    api, headers, project, make_media, owner
):
    pid = project["id"]
    edit_ok(api, headers, project, "photo.source", {"media_id": make_media(owner)})
    edit_ok(api, headers, project, "photo.adjust", {"exposure": 1})
    version = api.post(f"{BASE}/{pid}/versions", json={"name": "v"}, headers=headers).json()
    edit_ok(api, headers, project, "photo.adjust", {"exposure": 2})
    assert photo_state(api, headers, project)["adjust"]["exposure"] == 2

    history(api, headers, project, "undo")
    state = photo_state(api, headers, project)
    assert state["adjust"]["exposure"] == 1 and state["applied_sequences"] == [1, 2]
    history(api, headers, project, "redo")
    assert photo_state(api, headers, project)["adjust"]["exposure"] == 2
    history(api, headers, project, "undo")
    history(api, headers, project, "undo")
    assert photo_state(api, headers, project)["adjust"]["exposure"] == 0
    response = api.post(
        f"{BASE}/{pid}/versions/{version['id']}/restore",
        json={
            "base_sequence": head(api, headers, project),
            "client_operation_id": str(uuid.uuid4()),
        },
        headers=headers,
    )
    assert response.status_code == 201
    state = photo_state(api, headers, project)
    assert state["adjust"]["exposure"] == 1
    assert state["head_sequence"] == head(api, headers, project)


def test_legacy_invalid_parameters_are_ignored_by_the_state(api, headers, project, db_session):
    """Operations stored before validation (e.g. photo.crop {}) are reported, not applied."""
    from app.models.projects import Project, ProjectOperation

    edit_ok(api, headers, project, "photo.adjust", {"exposure": 1})
    row = db_session.get(Project, uuid.UUID(project["id"]))
    db_session.add(
        ProjectOperation(
            project_id=row.id,
            sequence=2,
            type="photo.crop",
            parameters={},
            client_operation_id=uuid.uuid4(),
        )
    )
    row.head_sequence = 2
    db_session.commit()
    edit_ok(api, headers, project, "photo.adjust_exposure", {"ev": 1})
    state = photo_state(api, headers, project)
    assert state["applied_sequences"] == [1]
    assert state["ignored_sequences"] == [2, 3]
    assert state["crop"]["width"] == 1


@pytest.mark.parametrize("kind", ["video", "audio", "mixed"])
def test_photo_state_only_for_photo_projects(api, headers, kind):
    other = create_project(api, headers, kind=kind)
    response = api.get(f"{BASE}/{other['id']}/photo-state", headers=headers)
    assert_error(response, 409, "not_a_photo_project")


def test_photo_state_of_a_project_in_the_trash_is_readable(api, headers, project):
    edit_ok(api, headers, project, "photo.flip", {"horizontal": True})
    assert api.delete(f"{BASE}/{project['id']}", headers=headers).status_code == 204
    assert photo_state(api, headers, project)["flip"]["horizontal"] is True


def test_photo_state_requires_authentication_and_a_known_project(api, headers, project):
    assert_error(api.get(f"{BASE}/{project['id']}/photo-state"), 401, "unauthorized")
    response = api.get(f"{BASE}/{uuid.uuid4()}/photo-state", headers=headers)
    assert_error(response, 404, "not_found")
    response = api.get(f"{BASE}/not-a-uuid/photo-state", headers=headers)
    assert_error(response, 422, "validation_error")
