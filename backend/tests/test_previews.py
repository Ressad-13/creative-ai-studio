import io
import uuid

import pytest
from PIL import Image

from app.models.jobs import Job
from app.models.media import Media
from app.services import previews
from app.services.jobs import JobFailure
from app.services.media import VERIFIED_PROGRESS
from app.workers.jobs import run_once
from tests.test_media_support import image_bytes, upload_whole


def open_jpeg(data: bytes) -> Image.Image:
    image = Image.open(io.BytesIO(data))
    assert image.format == "JPEG"
    return image


@pytest.mark.parametrize(
    ("size", "fmt", "expected"),
    [
        ((2000, 1000), "PNG", (512, 256)),
        ((300, 900), "JPEG", (171, 512)),
        ((100, 50), "WEBP", (100, 50)),
        ((640, 480), "TIFF", (512, 384)),
    ],
)
def test_thumbnails_are_jpeg_within_512_px(size, fmt, expected):
    data, width, height = previews.make_thumbnail(io.BytesIO(image_bytes(size, fmt)))
    assert (width, height) == size
    assert open_jpeg(data).size == expected


def test_exif_orientation_is_applied():
    # Orientation 6: the stored 400x200 pixels are displayed rotated, 200x400.
    source = image_bytes((400, 200), "JPEG", exif_orientation=6)
    data, width, height = previews.make_thumbnail(io.BytesIO(source))
    assert (width, height) == (200, 400)
    assert open_jpeg(data).size == (200, 400)


def test_transparent_images_get_a_white_background():
    source = image_bytes((40, 40), "PNG", color=(0, 0, 0, 0), mode="RGBA")
    data, _, _ = previews.make_thumbnail(io.BytesIO(source))
    assert open_jpeg(data).convert("RGB").getpixel((20, 20)) >= (250, 250, 250)


def test_decompression_bombs_are_refused(monkeypatch):
    monkeypatch.setattr(previews, "MAX_IMAGE_PIXELS", 10_000)
    with pytest.raises(JobFailure) as error:
        previews.make_thumbnail(io.BytesIO(image_bytes((200, 200))))
    assert error.value.code == "image_too_large" and error.value.retryable is False


def test_pillow_limit_is_set():
    assert Image.MAX_IMAGE_PIXELS == previews.MAX_IMAGE_PIXELS


def test_undecodable_image_is_a_permanent_failure():
    with pytest.raises(JobFailure) as error:
        previews.make_thumbnail(io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"garbage" * 10))
    assert error.value.code == "invalid_image" and error.value.retryable is False


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


def test_corrupt_image_fails_the_job_and_the_media(api, headers, settings, db_session):
    data = b"\xff\xd8\xff\xe0" + b"not really a jpeg" * 20
    completed = upload_whole(api, headers, data, "image/jpeg", filename="broken.jpg")
    assert run_once(api.app.state.database, settings)[1] == "failed"
    job = db_session.get(Job, uuid.UUID(completed["job_id"]))
    assert job.error == {"code": "invalid_image", "message": "L'image ne peut pas être décodée."}
    assert job.attempts == 1
    media = db_session.get(Media, uuid.UUID(completed["media"]["id"]))
    assert media.status == "failed" and media.thumbnail_key is None


@pytest.mark.parametrize(
    ("data", "content_type", "reason"),
    [
        (b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic" + b"\x00" * 32, "image/heic", "heic"),
        (b"ID3\x04\x00\x00\x00\x00\x00\x00" + b"\x00" * 32, "audio/mpeg", "audio"),
        (b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 32, "audio/wav", "audio"),
        (b"\x1a\x45\xdf\xa3" + b"\x00" * 32, "video/webm", "video"),
    ],
)
def test_types_without_a_thumbnail_decoder_never_claim_one(
    api, headers, settings, db_session, data, content_type, reason
):
    completed = upload_whole(api, headers, data, content_type, filename="file")
    assert run_once(api.app.state.database, settings)[1] == "succeeded"
    job = db_session.get(Job, uuid.UUID(completed["job_id"]))
    assert job.result == {"thumbnail": "unsupported_type"}
    media = db_session.get(Media, uuid.UUID(completed["media"]["id"]))
    assert media.status == "ready" and media.thumbnail_key is None
    assert media.width is None and media.height is None
    # The API says why there is no preview; the original is kept and downloadable.
    body = api.get(f"/api/v1/media/{media.id}", headers=headers).json()
    assert body["preview"] == {"status": "unavailable", "reason": reason}
    assert api.get(f"/api/v1/media/{media.id}/download", headers=headers).status_code == 200


def test_media_deleted_before_processing(api, headers, settings, db_session):
    completed = upload_whole(api, headers, image_bytes())
    media_id = completed["media"]["id"]
    assert api.delete(f"/api/v1/media/{media_id}", headers=headers).status_code == 204
    # Deleting the media cancelled its job, so the worker has nothing to do.
    assert run_once(api.app.state.database, settings) is None
    assert db_session.get(Job, uuid.UUID(completed["job_id"])).status == "cancelled"


def test_cancelling_after_verification_leaves_the_media_ready(api, headers, settings, db_session):
    completed = upload_whole(api, headers, image_bytes())
    # The worker verified the checksum (VERIFIED_PROGRESS), then the job is cancelled.
    job = db_session.get(Job, uuid.UUID(completed["job_id"]))
    job.status, job.progress = "running", VERIFIED_PROGRESS
    db_session.commit()
    response = api.post(f"/api/v1/jobs/{completed['job_id']}/cancel", headers=headers)
    assert response.status_code == 200 and response.json()["status"] == "cancelled"
    media = api.get(f"/api/v1/media/{completed['media']['id']}", headers=headers).json()
    assert media["status"] == "ready" and media["thumbnail_available"] is False
    assert run_once(api.app.state.database, settings) is None


def test_cancelling_before_verification_returns_the_media_to_pending_upload(
    api, headers, settings, db_session
):
    """An unverified file never becomes ready: the upload can be completed again."""
    data = image_bytes()
    completed = upload_whole(api, headers, data)
    media_id = completed["media"]["id"]
    response = api.post(f"/api/v1/jobs/{completed['job_id']}/cancel", headers=headers)
    assert response.status_code == 200 and response.json()["status"] == "cancelled"
    media = api.get(f"/api/v1/media/{media_id}", headers=headers).json()
    assert media["status"] == "pending_upload" and media["received_bytes"] == len(data)
    assert media["error"] is None
    assert run_once(api.app.state.database, settings) is None
    response = api.post(f"/api/v1/media/{media_id}/complete", headers=headers)
    assert response.status_code == 202
    assert run_once(api.app.state.database, settings)[1] == "succeeded"
    assert api.get(f"/api/v1/media/{media_id}", headers=headers).json()["status"] == "ready"


@pytest.mark.parametrize(
    ("content_type", "status", "thumbnail", "expected"),
    [
        ("image/jpeg", "ready", True, ("available", None)),
        ("image/png", "processing", False, ("pending", None)),
        ("image/webp", "pending_upload", False, ("pending", None)),
        ("image/jpeg", "failed", False, ("failed", "processing_failed")),
        ("image/tiff", "ready", False, ("unavailable", "not_generated")),
        ("image/heic", "processing", False, ("unavailable", "heic")),
        ("image/heif", "ready", False, ("unavailable", "heic")),
        ("video/mp4", "ready", False, ("unavailable", "video")),
        ("video/quicktime", "failed", False, ("unavailable", "video")),
        ("audio/aac", "ready", False, ("unavailable", "audio")),
        ("application/octet-stream", "ready", False, ("unavailable", "unsupported_format")),
    ],
)
def test_preview_status_and_reason(content_type, status, thumbnail, expected):
    from app.schemas.media import media_preview

    preview = media_preview(content_type, status, thumbnail)
    assert (preview.status, preview.reason) == expected


def test_a_failed_image_reports_a_failed_preview(api, headers, settings, db_session):
    data = b"\xff\xd8\xff\xe0" + b"not really a jpeg" * 20
    completed = upload_whole(api, headers, data, "image/jpeg", filename="broken.jpg")
    assert completed["media"]["preview"] == {"status": "pending", "reason": None}
    run_once(api.app.state.database, settings)
    body = api.get(f"/api/v1/media/{completed['media']['id']}", headers=headers).json()
    assert body["preview"] == {"status": "failed", "reason": "processing_failed"}


def test_wav_metadata_reads_the_header_only():
    import wave

    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(2)
        wav.setsampwidth(1)
        wav.setframerate(44_100)
        wav.writeframes(bytes(44_100 * 2 // 4))  # 250 ms
    data = output.getvalue()
    header = data[: data.index(b"data") + 8]  # no sample at all
    assert previews.read_wav_metadata(header, len(data)) == {
        "duration_ms": 250,
        "sample_rate": 44_100,
        "channels": 2,
        "sample_width": 1,
    }
