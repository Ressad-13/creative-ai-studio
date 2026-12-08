"""Client-reported metadata (V3) and WAV metadata measured by the server (A3)."""

from __future__ import annotations

import io
import logging
import struct
import uuid
import wave

import pytest

from app.models.jobs import Job
from app.models.media import Media
from app.services import previews
from app.workers.jobs import run_once
from tests.test_media_support import create_media, image_bytes, upload_whole

MP4 = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2" + bytes(64)
HEIC = b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic" + bytes(64)
MP3 = b"ID3\x04\x00\x00\x00\x00\x00\x00" + bytes(64)


def wav_bytes(
    seconds: float = 1.5, rate: int = 8000, channels: int = 1, sample_width: int = 2
) -> bytes:
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(channels)
        wav.setsampwidth(sample_width)
        wav.setframerate(rate)
        wav.writeframes(bytes(int(seconds * rate) * channels * sample_width))
    return output.getvalue()


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


def url(media_id: str) -> str:
    return f"/api/v1/media/{media_id}/metadata"


def ready_media(api, settings, headers, data: bytes, content_type: str) -> dict:
    completed = upload_whole(api, headers, data, content_type, filename="file")
    assert run_once(api.app.state.database, settings)[1] == "succeeded"
    return api.get(f"/api/v1/media/{completed['media']['id']}", headers=headers).json()


def error_code(response) -> str:
    return response.json()["error"]["code"]


# --- V3: client-reported metadata ----------------------------------------------------


def test_video_metadata_reported_by_the_client(api, settings, headers):
    media = ready_media(api, settings, headers, MP4, "video/mp4")
    assert media["metadata_source"] is None and media["duration_ms"] is None
    response = api.patch(
        url(media["id"]),
        json={"duration_ms": 12_345, "width": 1920, "height": 1080},
        headers={**headers, "If-Match": str(media["version"])},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["duration_ms"], body["width"], body["height"]) == (12_345, 1920, 1080)
    assert body["metadata_source"] == "client"
    assert body["version"] == media["version"] + 1
    # The same values again change nothing (no version bump).
    again = api.patch(url(media["id"]), json={"duration_ms": 12_345}, headers=headers)
    assert again.status_code == 200 and again.json()["version"] == body["version"]
    listed = api.get("/api/v1/media", headers=headers).json()["items"][0]
    assert listed["metadata_source"] == "client" and listed["duration_ms"] == 12_345


def test_metadata_while_processing(api, headers):
    completed = upload_whole(api, headers, HEIC, "image/heic", filename="a.heic")
    assert completed["media"]["status"] == "processing"
    response = api.patch(
        url(completed["media"]["id"]), json={"width": 4032, "height": 3024}, headers=headers
    )
    assert response.status_code == 200, response.text
    assert response.json()["metadata_source"] == "client"


def test_media_without_file_cannot_get_metadata(api, headers):
    created = create_media(api, headers, MP4, "video/mp4")
    response = api.patch(url(created["media"]["id"]), json={"duration_ms": 10}, headers=headers)
    assert response.status_code == 409 and error_code(response) == "media_not_ready"


def test_outdated_if_match_is_a_conflict(api, settings, headers):
    media = ready_media(api, settings, headers, MP4, "video/mp4")
    response = api.patch(
        url(media["id"]),
        json={"duration_ms": 10},
        headers={**headers, "If-Match": str(media["version"] + 5)},
    )
    assert response.status_code == 409 and error_code(response) == "version_conflict"
    assert response.json()["error"]["current_version"] == media["version"]


@pytest.mark.parametrize(
    "body",
    [
        {"duration_ms": 0},
        {"duration_ms": -1},
        {"duration_ms": 24 * 3600 * 1000 + 1},
        {"width": 0, "height": 10},
        {"width": 65_536, "height": 10},
        {"duration_ms": 10, "fps": 30},
        {"duration_ms": "long"},
    ],
)
def test_out_of_range_values_are_refused(api, settings, headers, body):
    media = ready_media(api, settings, headers, MP4, "video/mp4")
    response = api.patch(url(media["id"]), json=body, headers=headers)
    assert response.status_code == 422 and error_code(response) == "validation_error"


@pytest.mark.parametrize(
    "body",
    [{}, {"duration_ms": None}, {"width": 100}, {"width": 20_000, "height": 20_000}],
)
def test_inconsistent_metadata_is_refused(api, settings, headers, body):
    media = ready_media(api, settings, headers, MP4, "video/mp4")
    response = api.patch(url(media["id"]), json=body, headers=headers)
    assert response.status_code == 422 and error_code(response) == "invalid_metadata"


def test_maximum_values_are_accepted(api, settings, headers):
    media = ready_media(api, settings, headers, MP4, "video/mp4")
    response = api.patch(
        url(media["id"]),
        json={"duration_ms": 24 * 3600 * 1000, "width": 10_000, "height": 10_000},
        headers=headers,
    )
    assert response.status_code == 200, response.text


@pytest.mark.parametrize(
    ("data", "content_type", "body", "fields"),
    [
        (HEIC, "image/heic", {"duration_ms": 10}, ["duration_ms"]),
        (MP3, "audio/mpeg", {"width": 10, "height": 10}, ["height", "width"]),
        (image_bytes(), "image/png", {"duration_ms": 10}, ["duration_ms"]),
    ],
)
def test_fields_meaningless_for_the_type_are_refused(
    api, settings, headers, data, content_type, body, fields
):
    media = ready_media(api, settings, headers, data, content_type)
    response = api.patch(url(media["id"]), json=body, headers=headers)
    assert response.status_code == 422 and error_code(response) == "metadata_not_applicable"
    assert response.json()["error"]["fields"] == fields


def test_server_measured_image_dimensions_are_never_overwritten(api, settings, headers):
    media = ready_media(api, settings, headers, image_bytes((64, 48)), "image/png")
    assert (media["width"], media["height"], media["metadata_source"]) == (64, 48, "server")
    response = api.patch(url(media["id"]), json={"width": 10, "height": 10}, headers=headers)
    assert response.status_code == 409 and error_code(response) == "metadata_measured_by_server"
    after = api.get(f"/api/v1/media/{media['id']}", headers=headers).json()
    assert (after["width"], after["height"], after["version"]) == (64, 48, media["version"])


def test_audio_duration_reported_by_the_client(api, settings, headers):
    media = ready_media(api, settings, headers, MP3, "audio/mpeg")
    response = api.patch(url(media["id"]), json={"duration_ms": 180_000}, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["metadata_source"] == "client"


def test_another_users_media_is_not_found(api, settings, headers, user_factory, auth_headers):
    media = ready_media(api, settings, headers, MP4, "video/mp4")
    intruder = auth_headers(user_factory())
    response = api.patch(url(media["id"]), json={"duration_ms": 10}, headers=intruder)
    assert response.status_code == 404 and error_code(response) == "not_found"
    after = api.get(f"/api/v1/media/{media['id']}", headers=headers).json()
    assert after["duration_ms"] is None and after["version"] == media["version"]


def test_metadata_requires_a_token(api):
    response = api.patch(url(str(uuid.uuid4())), json={"duration_ms": 10})
    assert response.status_code == 401


# --- A3: WAV metadata measured by the server -------------------------------------------


def test_wav_duration_measured_by_the_server(api, settings, headers, db_session):
    data = wav_bytes(seconds=1.5, rate=8000, channels=2)
    completed = upload_whole(api, headers, data, "audio/wav", filename="a.wav")
    assert run_once(api.app.state.database, settings)[1] == "succeeded"
    job = db_session.get(Job, uuid.UUID(completed["job_id"]))
    assert job.result == {
        "thumbnail": "unsupported_type",
        "duration_ms": 1500,
        "sample_rate": 8000,
        "channels": 2,
        "sample_width": 2,
    }
    media = api.get(f"/api/v1/media/{completed['media']['id']}", headers=headers).json()
    assert media["status"] == "ready" and media["duration_ms"] == 1500
    assert media["metadata_source"] == "server"
    assert media["preview"] == {"status": "unavailable", "reason": "audio"}
    assert media["width"] is None and media["height"] is None
    # The client cannot overwrite what the server measured.
    response = api.patch(url(media["id"]), json={"duration_ms": 99}, headers=headers)
    assert response.status_code == 409 and error_code(response) == "metadata_measured_by_server"


def test_x_wav_is_measured_too(api, settings, headers):
    media = ready_media(api, settings, headers, wav_bytes(seconds=0.25), "audio/x-wav")
    assert media["duration_ms"] == 250 and media["metadata_source"] == "server"


def test_server_duration_replaces_a_client_report_made_while_processing(api, settings, headers):
    completed = upload_whole(api, headers, wav_bytes(seconds=2), "audio/wav", filename="a.wav")
    media_id = completed["media"]["id"]
    response = api.patch(url(media_id), json={"duration_ms": 7}, headers=headers)
    assert response.status_code == 200 and response.json()["metadata_source"] == "client"
    assert run_once(api.app.state.database, settings)[1] == "succeeded"
    media = api.get(f"/api/v1/media/{media_id}", headers=headers).json()
    assert media["duration_ms"] == 2000 and media["metadata_source"] == "server"


def test_unreadable_wav_stays_ready_without_duration(api, settings, headers, db_session, caplog):
    # A WAV signature with a zeroed fmt chunk: the wave module refuses it.
    data = b"RIFF\x24\x00\x00\x00WAVEfmt " + bytes(32)
    completed = upload_whole(api, headers, data, "audio/wav", filename="a.wav")
    with caplog.at_level(logging.WARNING, logger="app.services.previews"):
        assert run_once(api.app.state.database, settings)[1] == "succeeded"
    assert "WAV header unreadable" in caplog.text
    job = db_session.get(Job, uuid.UUID(completed["job_id"]))
    assert job.result == {"thumbnail": "unsupported_type"}
    media = api.get(f"/api/v1/media/{completed['media']['id']}", headers=headers).json()
    assert media["status"] == "ready" and media["duration_ms"] is None
    assert media["metadata_source"] is None
    # The server did not measure it: the client may report what it decoded.
    response = api.patch(url(media["id"]), json={"duration_ms": 1234}, headers=headers)
    assert response.status_code == 200 and response.json()["metadata_source"] == "client"


def test_other_audio_formats_are_never_read(api, settings, headers, db_session, monkeypatch):
    def fail(*_args, **_kwargs):
        raise AssertionError("only WAV files are read")

    monkeypatch.setattr(previews, "measure_wav", fail)
    completed = upload_whole(api, headers, MP3, "audio/mpeg", filename="a.mp3")
    assert run_once(api.app.state.database, settings)[1] == "succeeded"
    media = db_session.get(Media, uuid.UUID(completed["media"]["id"]))
    assert media.duration_ms is None


def test_wav_frame_count_is_capped_by_the_bytes_present():
    data = bytearray(wav_bytes(seconds=1, rate=1000, channels=1, sample_width=1))
    # Claim a huge data chunk (like a streamed recording) without the bytes.
    data_offset = data.index(b"data") + 4
    data[data_offset : data_offset + 4] = struct.pack("<I", 0xFFFFFFFF)
    metadata = previews.read_wav_metadata(bytes(data), len(data))
    assert metadata is not None and metadata["duration_ms"] == 1000


def test_wav_header_beyond_the_read_limit_is_not_measured(monkeypatch):
    data = wav_bytes(seconds=1)
    monkeypatch.setattr(previews, "WAV_HEADER_MAX_BYTES", 20)
    assert previews.read_wav_metadata(data[: previews.WAV_HEADER_MAX_BYTES], len(data)) is None


@pytest.mark.parametrize(
    "header",
    [b"", b"RIFF", b"RIFF\x24\x00\x00\x00WAVE", b"RIFF\xff\xff\xff\xffWAVEdata\x00\x00\x00\x00"],
)
def test_truncated_wav_headers_are_unreadable(header):
    assert previews.read_wav_metadata(header, 10_000) is None
