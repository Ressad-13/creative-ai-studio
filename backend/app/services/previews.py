"""Processing of imported media: checksum verification, then thumbnail (CLD-006).

The job (type ``media.thumbnail``, queued by POST /complete) first verifies the
SHA-256 of the whole file (app/services/media.py ``verify_checksum``), then
makes the thumbnail. Cancelling it before the checksum is verified returns the
media to ``pending_upload`` (it can be completed again); after, the media is
ready without thumbnail. A failed job marks the media failed; its error code
(checksum_mismatch, invalid_image, ...) is the media's ``error``.

Thumbnails are for images only for now.
Images decodable by Pillow (JPEG, PNG, WebP, TIFF) get a JPEG thumbnail of at
most 512 px, after applying the EXIF orientation; their width and height are
recorded. HEIC/HEIF images (no decoder installed), camera RAW photos (DNG, CR2, CR3,
NEF, ARW, RAF: stored only, decoded on the device), videos and audio files are
marked ready without a thumbnail and the job result says so
({"thumbnail": "unsupported_type"}): video frames need FFmpeg, a later decision.

WAV files (audio/wav, audio/x-wav) also get their duration measured with
Python's standard ``wave`` module (A3): only the header, read from the first
WAV_HEADER_MAX_BYTES of the file, is parsed (no sample is decoded). The job
result then adds duration_ms, sample_rate, channels and sample_width. A WAV
header that cannot be read (compressed or unusual WAV, header too far, ...) is
logged and leaves the duration null: it never fails the media. Other audio
formats (MP3, AAC, FLAC, Ogg) are never read on the server.

Concurrency: the job's final changes (status, version, thumbnail, measured
metadata) are applied to the media reloaded under a row lock
(``_lock_for_update``), so a PATCH /metadata, a deletion or a cancellation that
happened during processing is never overwritten and two states never share a
version.
"""

from __future__ import annotations

import io
import logging
import struct
import uuid
import warnings
import wave
from typing import Any

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import utcnow
from app.models.jobs import Job
from app.models.media import Media
from app.schemas.media import THUMBNAIL_CONTENT_TYPES
from app.services.jobs import JobCancelled, JobContext, JobFailure, register_handler
from app.services.storage import ObjectNotFoundError, Storage

logger = logging.getLogger("app.services.previews")

THUMBNAIL_JOB = "media.thumbnail"
THUMBNAIL_MAX_SIZE = 512
THUMBNAIL_QUALITY = 85
# Decompression bomb protection: images above this pixel count are refused
# before decoding (Pillow's own limit is also lowered to this value).
MAX_IMAGE_PIXELS = 100_000_000
EXIF_ORIENTATION = 0x0112
# Orientations 5 to 8 swap width and height.
ROTATED_ORIENTATIONS = frozenset({5, 6, 7, 8})
PILLOW_IMAGE_TYPES = THUMBNAIL_CONTENT_TYPES
WAV_CONTENT_TYPES = frozenset({"audio/wav", "audio/x-wav"})
# Only this many first bytes of a WAV file are read: its header must fit in them.
WAV_HEADER_MAX_BYTES = 1024 * 1024

Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS


def make_thumbnail(source: io.BufferedIOBase | Any) -> tuple[bytes, int, int]:
    """JPEG thumbnail bytes and the oriented width and height of the original.

    Raises JobFailure (not retryable) for undecodable or oversized images.
    """
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(source) as image:
                if image.width * image.height > MAX_IMAGE_PIXELS:
                    raise JobFailure(
                        "image_too_large", "The image has too many pixels.", retryable=False
                    )
                width, height = image.size
                if image.getexif().get(EXIF_ORIENTATION, 1) in ROTATED_ORIENTATIONS:
                    width, height = height, width
                # JPEG only: decode at a reduced scale, enough for the thumbnail.
                image.draft("RGB", (THUMBNAIL_MAX_SIZE, THUMBNAIL_MAX_SIZE))
                oriented = ImageOps.exif_transpose(image)
                oriented.thumbnail((THUMBNAIL_MAX_SIZE, THUMBNAIL_MAX_SIZE))
                if oriented.mode in ("RGBA", "LA") or (
                    oriented.mode == "P" and "transparency" in oriented.info
                ):
                    rgba = oriented.convert("RGBA")
                    background = Image.new("RGB", rgba.size, (255, 255, 255))
                    background.paste(rgba, mask=rgba.getchannel("A"))
                    oriented = background
                else:
                    oriented = oriented.convert("RGB")
                output = io.BytesIO()
                oriented.save(output, "JPEG", quality=THUMBNAIL_QUALITY, optimize=True)
    except JobFailure:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise JobFailure(
            "image_too_large", "The image has too many pixels.", retryable=False
        ) from exc
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError) as exc:
        raise JobFailure("invalid_image", "The image cannot be decoded.", retryable=False) from exc
    return output.getvalue(), width, height


def read_wav_metadata(header: bytes, size_bytes: int) -> dict[str, int] | None:
    """Duration and format of a PCM WAV file from its first bytes; None if unreadable.

    ``header`` holds the beginning of the file (at most WAV_HEADER_MAX_BYTES), up
    to and including the start of the data chunk; ``size_bytes`` is the size of
    the whole file. The frame count declared by the header is capped by the
    bytes actually present after it, so a header claiming more data (or the
    0xFFFFFFFF of a streamed recording) never inflates the duration.
    """
    source = io.BytesIO(header)
    try:
        with wave.open(source, "rb") as wav:
            rate = wav.getframerate()
            channels = wav.getnchannels()
            sample_width = wav.getsampwidth()
            frames = wav.getnframes()
            data_start = source.tell()
    except (wave.Error, EOFError, struct.error, ValueError, OSError):
        return None
    if rate <= 0 or channels <= 0 or sample_width <= 0 or frames < 0:
        return None
    present = max(0, size_bytes - data_start) // (channels * sample_width)
    frames = min(frames, present)
    return {
        "duration_ms": frames * 1000 // rate,
        "sample_rate": rate,
        "channels": channels,
        "sample_width": sample_width,
    }


def measure_wav(storage: Storage, media: Media) -> dict[str, int] | None:
    """WAV metadata of a stored media, or None (logged) when it cannot be read."""
    try:
        header = b"".join(storage.read_range(media.storage_key, 0, WAV_HEADER_MAX_BYTES))
    except ObjectNotFoundError:
        logger.warning("media %s: WAV file missing, duration not measured", media.id)
        return None
    metadata = read_wav_metadata(header, media.size_bytes)
    if metadata is None:
        logger.warning("media %s: WAV header unreadable, duration not measured", media.id)
    return metadata


def _media(db: Session, media_id: uuid.UUID, *, for_update: bool = False) -> Media | None:
    query = select(Media).where(Media.id == media_id)
    if for_update:
        # Reload under a row lock: the version is bumped from the committed state.
        query = query.with_for_update().execution_options(populate_existing=True)
    return db.scalar(query)


def _media_of(db: Session, job: Job) -> Media | None:
    """The job's media, locked (the hooks run after the job row was updated)."""
    try:
        return _media(db, uuid.UUID(str(job.payload.get("media_id"))), for_update=True)
    except ValueError:
        return None


def _mark(media: Media, status: str) -> None:
    media.status = status
    media.version += 1
    media.updated_at = utcnow()


def _lock_for_update(ctx: JobContext, media_id: uuid.UUID) -> Media:
    """The job's media, reloaded under a row lock, for the job's final changes.

    The processing job runs for a while: meanwhile the owner can report metadata
    (PATCH /metadata), delete the media or cancel the job. Its final changes are
    therefore applied to a fresh copy, read under lock, never to the copy loaded
    when the job started (two states with the same version otherwise). Locks the
    job row first, then the media row: the order of cancellation and deletion,
    so they never deadlock. Raises JobCancelled when the job is no longer
    running, JobFailure when the media vanished or is no longer processing.
    """
    status = ctx.db.scalar(select(Job.status).where(Job.id == ctx.job_id).with_for_update())
    if status != "running":
        raise JobCancelled()
    media = _media(ctx.db, media_id, for_update=True)
    if media is None or media.owner_id != ctx.owner_id:
        raise JobFailure("media_not_found", "The media no longer exists.", retryable=False)
    if media.status != "processing":
        raise JobFailure(
            "media_not_processing", "The media is no longer being processed.", retryable=False
        )
    return media


def _discard_thumbnail(ctx: JobContext, media_id: uuid.UUID, key: str) -> None:
    """Remove a thumbnail this job wrote, unless its media references it."""
    ctx.db.rollback()
    referenced = ctx.db.scalar(select(Media.thumbnail_key).where(Media.id == media_id))
    ctx.db.rollback()
    if referenced != key:
        ctx.storage.delete(key)


def _on_cancel(db: Session, job: Job) -> None:
    """A verified media stays usable without thumbnail; an unverified one waits again."""
    from app.services.media import VERIFIED_PROGRESS

    media = _media_of(db, job)
    if media is not None and media.status == "processing":
        _mark(media, "ready" if job.progress >= VERIFIED_PROGRESS else "pending_upload")


def _on_failure(db: Session, job: Job) -> None:
    from app.services.media import VERIFICATION_ERRORS

    media = _media_of(db, job)
    if media is not None and media.status == "processing":
        _mark(media, "failed")
        if (job.error or {}).get("code") in VERIFICATION_ERRORS:
            media.received_bytes = 0  # the rejected content was deleted


@register_handler(THUMBNAIL_JOB, on_cancel=_on_cancel, on_failure=_on_failure)
def generate_thumbnail(ctx: JobContext) -> dict[str, Any]:
    from app.services.media import thumbnail_storage_key, verify_checksum

    try:
        media_id = uuid.UUID(str(ctx.payload.get("media_id")))
    except ValueError as exc:
        raise JobFailure("invalid_payload", "The job has no media id.", retryable=False) from exc
    media = _media(ctx.db, media_id)
    if media is None or media.owner_id != ctx.owner_id:
        raise JobFailure("media_not_found", "The media no longer exists.", retryable=False)

    verify_checksum(ctx, media)
    if media.content_type not in PILLOW_IMAGE_TYPES:
        result: dict[str, Any] = {"thumbnail": "unsupported_type"}
        audio = None
        if media.content_type in WAV_CONTENT_TYPES:
            ctx.progress(50)
            audio = measure_wav(ctx.storage, media)
        media = _lock_for_update(ctx, media_id)
        if audio is not None:
            # Server-measured: replaces a duration the client may have reported.
            media.duration_ms = audio["duration_ms"]
            result.update(audio)
        _mark(media, "ready")
        return result

    ctx.progress(50)
    try:
        with ctx.storage.open(media.storage_key) as source:
            data, width, height = make_thumbnail(source)
    except ObjectNotFoundError as exc:
        raise JobFailure("file_missing", "The stored file is missing.", retryable=False) from exc
    ctx.progress(80)
    key = thumbnail_storage_key(media.owner_id, media.id)
    ctx.storage.put(key, data)
    try:
        media = _lock_for_update(ctx, media_id)
    except (JobCancelled, JobFailure):
        # Cancelled or deleted meanwhile: never leave an unreferenced thumbnail.
        _discard_thumbnail(ctx, media_id, key)
        raise
    media.thumbnail_key = key
    media.width, media.height = width, height
    _mark(media, "ready")
    return {
        "thumbnail": "created",
        "width": width,
        "height": height,
        "thumbnail_bytes": len(data),
    }
