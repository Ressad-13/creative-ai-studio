"""GET /api/v1/projects/operation-types: machine-readable catalog of the registered types."""

from __future__ import annotations

import pytest

from app.schemas.operations_audio import AUDIO_OPERATION_TYPES
from app.schemas.operations_photo import PHOTO_OPERATION_TYPES
from app.schemas.operations_video import VIDEO_OPERATION_TYPES
from app.services.operations_catalog import parameters_schema
from tests.test_projects_support import BASE

URL = f"{BASE}/operation-types"


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


@pytest.fixture
def catalog(api, headers):
    response = api.get(URL, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def test_catalog_lists_every_registered_type(catalog):
    registered = {**PHOTO_OPERATION_TYPES, **VIDEO_OPERATION_TYPES, **AUDIO_OPERATION_TYPES}
    assert catalog["catalog_version"] == 1
    assert catalog["json_schema_dialect"] == "https://json-schema.org/draft/2020-12/schema"
    assert catalog["reserved_namespaces"] == ["history"]
    types = [entry["type"] for entry in catalog["types"]]
    assert types == sorted(registered)
    assert "photo.adjust_exposure" not in types  # legacy, free parameters
    for entry in catalog["types"]:
        assert entry["type"] == f"{entry['namespace']}.{entry['name']}"
        assert entry["description"] and "\n" not in entry["description"]
        schema = entry["parameters_schema"]
        assert schema["type"] == "object"
        assert schema["additionalProperties"] is False
        assert schema == parameters_schema(registered[entry["type"]])


def test_catalog_names_the_state_endpoint_of_each_namespace(catalog):
    assert catalog["namespaces"] == [
        {
            "namespace": "photo",
            "state_endpoint": "/api/v1/projects/{project_id}/photo-state",
            "state_schema_version": 1,
            "project_kinds": ["photo"],
        },
        {
            "namespace": "video",
            "state_endpoint": "/api/v1/projects/{project_id}/video-state",
            "state_schema_version": 1,
            "project_kinds": ["video", "mixed"],
        },
        {
            "namespace": "audio",
            "state_endpoint": "/api/v1/projects/{project_id}/audio-state",
            "state_schema_version": 1,
            "project_kinds": ["audio", "mixed"],
        },
    ]


def test_parameter_schemas_carry_the_validation_rules(catalog):
    by_type = {entry["type"]: entry["parameters_schema"] for entry in catalog["types"]}
    adjust = by_type["photo.adjust"]
    assert adjust["minProperties"] == 1
    assert adjust["properties"]["exposure"] == {
        "maximum": 5.0,
        "minimum": -5.0,
        "title": "Exposure",
        "type": "number",
    }  # no "default": null for a field that must not be null
    add = by_type["video.clip_add"]
    assert set(add["required"]) == {"clip_id", "media_id", "track", "start_ms"}
    assert add["properties"]["clip_id"] == {"format": "uuid", "title": "Clip Id", "type": "string"}
    assert add["properties"]["track"]["maximum"] == 15
    assert add["properties"]["start_ms"]["type"] == "integer"
    assert {"type": "null"} in add["properties"]["out_ms"]["anyOf"]
    assert by_type["video.clip_move"]["anyOf"] == [
        {"required": ["track"]},
        {"required": ["start_ms"]},
    ]
    assert by_type["audio.gain"]["properties"]["gain_db"]["minimum"] == -60.0
    assert by_type["audio.fade"]["properties"]["fade_in_ms"]["maximum"] == 600_000


def test_catalog_requires_authentication(api):
    assert api.get(URL).status_code == 401


def test_catalog_does_not_shadow_project_routes(api, headers):
    """/operation-types is matched before /{project_id}; real projects still resolve."""
    created = api.post(BASE, json={"name": "P", "kind": "video"}, headers=headers).json()
    assert api.get(f"{BASE}/{created['id']}", headers=headers).status_code == 200
    assert api.get(f"{BASE}/operation-types", headers=headers).status_code == 200
