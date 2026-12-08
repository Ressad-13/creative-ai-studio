"""Media error responses follow the API conventions (If-Match like the projects API)."""

from __future__ import annotations

import pytest

from tests.test_media_support import create_media, upload_whole

MP4 = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2" + bytes(64)


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


@pytest.mark.parametrize("value", ["abc", "1.5", "-1", '"x"', ""])
def test_malformed_if_match_is_422_on_delete_and_metadata(api, headers, value):
    media_id = upload_whole(api, headers, MP4, "video/mp4", filename="a.mp4")["media"]["id"]
    for response in (
        api.delete(f"/api/v1/media/{media_id}", headers={**headers, "If-Match": value}),
        api.patch(
            f"/api/v1/media/{media_id}/metadata",
            json={"duration_ms": 10},
            headers={**headers, "If-Match": value},
        ),
    ):
        assert response.status_code == 422, response.text
        assert response.json()["error"]["code"] == "invalid_if_match"
    assert api.get(f"/api/v1/media/{media_id}", headers=headers).status_code == 200


@pytest.mark.parametrize("form", ["{v}", '"{v}"', 'W/"{v}"'])
def test_if_match_accepts_the_projects_forms(api, headers, form):
    media = create_media(api, headers, b"abc")["media"]
    value = form.format(v=media["version"])
    response = api.delete(f"/api/v1/media/{media['id']}", headers={**headers, "If-Match": value})
    assert response.status_code == 204


def test_outdated_if_match_reports_the_current_version(api, headers):
    media = create_media(api, headers, b"abc")["media"]
    response = api.delete(f"/api/v1/media/{media['id']}", headers={**headers, "If-Match": "9"})
    assert response.status_code == 409
    error = response.json()["error"]
    assert error["code"] == "version_conflict" and error["current_version"] == media["version"]


def test_the_contract_documents_the_media_errors(api):
    paths = api.get("/openapi.json").json()["paths"]
    delete = paths["/api/v1/media/{media_id}"]["delete"]["responses"]
    assert {"401", "404", "409", "422", "429"} <= set(delete)
    listing = paths["/api/v1/media"]["get"]
    names = {parameter["name"] for parameter in listing["parameters"]}
    assert {"q", "kind", "sort", "status", "project_id", "limit", "cursor"} <= names
    reasons = api.get("/openapi.json").json()["components"]["schemas"]["MediaPreview"]
    assert "raw" in str(reasons)
