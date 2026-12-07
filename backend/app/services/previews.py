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
recorded. HEIC/HEIF images (no decoder installed), videos and audio files are
marked ready without a thumbnail and the job result says so
({"thumbnail": "unsupported_type"}): video frames need FFmpeg, a later decision.
"""

from __future__ import annotations

import io
import uuid
import warnings
from typing import Any

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import utcnow
from app.models.jobs import Job
from app.models.media import Media
from app.schemas.media import THUMBNAIL_CONTENT_TYPES
from app.services.jobs import JobContext, JobFailure, register_handler
from app.services.storage import ObjectNotFoundError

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


def _media(db: Session, media_id: uuid.UUID) -> Media | None:
    return db.scalar(select(Media).where(Media.id == media_id))


def _media_of(db: Session, job: Job) -> Media | None:
    try:
        return _media(db, uuid.UUID(str(job.payload.get("media_id"))))
    except ValueError:
        return None


def _mark(media: Media, status: str) -> None:
    media.status = status
    media.version += 1
    media.updated_at = utcnow()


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
        ctx.check_cancelled()
        _mark(media, "ready")
        return {"thumbnail": "unsupported_type"}

    ctx.progress(50)
    try:
        with ctx.storage.open(media.storage_key) as source:
            data, width, height = make_thumbnail(source)
    except ObjectNotFoundError as exc:
        raise JobFailure("file_missing", "The stored file is missing.", retryable=False) from exc
    ctx.progress(80)
    key = thumbnail_storage_key(media.owner_id, media.id)
    ctx.storage.put(key, data)
    ctx.check_cancelled()
    media.thumbnail_key = key
    media.width, media.height = width, height
    _mark(media, "ready")
    return {
        "thumbnail": "created",
        "width": width,
        "height": height,
        "thumbnail_bytes": len(data),
    }
