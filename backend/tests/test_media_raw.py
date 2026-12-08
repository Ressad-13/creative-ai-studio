"""Camera RAW originals: stored as is, never decoded on the server (preview reason raw)."""

from __future__ import annotations

import uuid

import pytest

from app.models.jobs import Job
from app.models.media import Media
from app.schemas.media import RAW_CONTENT_TYPES, media_preview
from app.services import media as media_service
from app.services import previews
from app.workers.jobs import run_once
from tests.test_media_support import create_media, sha256, upload_whole

TIFF_LE = b"II*\x00\x08\x00\x00\x00" + bytes(64)
TIFF_BE = b"MM\x00*\x00\x00\x00\x08" + bytes(64)
CR2 = b"II*\x00\x10\x00\x00\x00CR\x02\x00" + bytes(64)
CR3 = b"\x00\x00\x00\x18ftypcrx \x00\x00\x00\x01crx isom" + bytes(64)
RAF = b"FUJIFILMCCD-RAW 0201FF383501" + bytes(64)

SAMPLES = [
    ("IMG_0001.DNG", "image/x-adobe-dng", TIFF_LE),
    ("IMG_0002.CR2", "image/x-canon-cr2", CR2),
    ("IMG_0003.CR3", "image/x-canon-cr3", CR3),
    ("DSC_0004.NEF", "image/x-nikon-nef", TIFF_BE),
    ("DSC00005.ARW", "image/x-sony-arw", TIFF_LE),
    ("DSCF0006.RAF", "image/x-fuji-raf", RAF),
]


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


def test_the_six_raw_types_are_allowed():
    assert RAW_CONTENT_TYPES == {content_type for _, content_type, _ in SAMPLES}
    assert RAW_CONTENT_TYPES <= media_service.ALLOWED_CONTENT_TYPES


@pytest.mark.parametrize(("filename", "content_type", "data"), SAMPLES)
def test_raw_files_are_stored_and_never_decoded(
    api, headers, settings, db_session, monkeypatch, filename, content_type, data
):
    def never(*_args, **_kwargs):
        raise AssertionError("a RAW file must never be decoded on the server")

    monkeypatch.setattr(previews, "make_thumbnail", never)
    completed = upload_whole(api, headers, data, content_type, filename=filename)
    assert completed["media"]["preview"] == {"status": "unavailable", "reason": "raw"}
    assert run_once(api.app.state.database, settings)[1] == "succeeded"
    job = db_session.get(Job, uuid.UUID(completed["job_id"]))
    assert job.result == {"thumbnail": "unsupported_type"}
    media = db_session.get(Media, uuid.UUID(completed["media"]["id"]))
    assert media.status == "ready" and media.thumbnail_key is None
    body = api.get(f"/api/v1/media/{media.id}", headers=headers).json()
    assert body["content_type"] == content_type and body["filename"] == filename
    assert body["preview"] == {"status": "unavailable", "reason": "raw"}
    assert body["width"] is None and body["metadata_source"] is None
    # The original is kept byte for byte and downloadable.
    assert (settings.media_storage_path / media.storage_key).read_bytes() == data
    assert api.get(f"/api/v1/media/{media.id}/download", headers=headers).status_code == 200
    assert api.get(f"/api/v1/media/{media.id}/thumbnail", headers=headers).status_code == 404


def test_the_client_can_report_raw_dimensions(api, headers, settings):
    completed = upload_whole(api, headers, TIFF_LE, "image/x-adobe-dng", filename="a.dng")
    run_once(api.app.state.database, settings)
    response = api.patch(
        f"/api/v1/media/{completed['media']['id']}/metadata",
        json={"width": 6000, "height": 4000},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    assert response.json()["metadata_source"] == "client"


@pytest.mark.parametrize(
    ("content_type", "data"),
    [
        ("image/x-fuji-raf", TIFF_LE),
        ("image/x-canon-cr3", TIFF_LE),
        ("image/x-adobe-dng", RAF),
        ("image/x-sony-arw", b"\xff\xd8\xff\xe0" + bytes(64)),
    ],
)
def test_raw_content_must_match_its_declared_type(api, headers, content_type, data):
    created = create_media(api, headers, data, content_type, filename="x.raw")
    from tests.test_media_support import path_and_query

    assert api.put(path_and_query(created["upload"]["url"]), content=data).status_code == 200
    response = api.post(f"/api/v1/media/{created['media']['id']}/complete", headers=headers)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "content_type_mismatch"


def test_raw_files_respect_the_maximum_size(api, headers, settings):
    body = {
        "filename": "big.dng",
        "content_type": "image/x-adobe-dng",
        "size_bytes": settings.media_max_upload_bytes + 1,
        "checksum_sha256": sha256(b"x"),
    }
    response = api.post("/api/v1/media", json=body, headers=headers)
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "file_too_large"


def test_generic_binary_types_stay_refused(api, headers):
    body = {
        "filename": "IMG_0001.DNG",
        "content_type": "application/octet-stream",
        "size_bytes": 10,
        "checksum_sha256": sha256(b"x"),
    }
    response = api.post("/api/v1/media", json=body, headers=headers)
    assert response.status_code == 415


def test_tiff_images_keep_their_thumbnail_path():
    assert "image/tiff" in media_service.sniff_content_types(TIFF_LE)
    assert media_preview("image/tiff", "ready", False).reason == "not_generated"
    assert media_preview("image/x-nikon-nef", "processing", False).reason == "raw"
