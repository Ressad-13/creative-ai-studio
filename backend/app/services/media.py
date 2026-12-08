"""Media library: import, verification, signed URLs and deletion.

MED-016 resumable upload, MED-017 checksum, MED-025 deletion with the stored
files, SEC-003 validation (allowlist, size, magic bytes), CLD-004 signed URLs.
Independent of HTTP: the routes translate the exceptions below to responses.

Completion is bounded: ``complete_upload`` only reads the file size and its
first bytes (magic bytes, SEC-003), then queues the processing job. The SHA-256
of the whole file is verified by that job (``verify_checksum``), before the
thumbnail; a mismatch fails the media and the job with ``checksum_mismatch``.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import re
import time
import unicodedata
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING

from sqlalchemy import and_, delete, or_, select
from sqlalchemy.orm import Session

from app.core.database import utcnow
from app.models.media import Media
from app.models.projects import Project
from app.schemas.media import MetadataSource
from app.services import jobs as job_service
from app.services.previews import (
    MAX_IMAGE_PIXELS,
    PILLOW_IMAGE_TYPES,
    THUMBNAIL_JOB,
    WAV_CONTENT_TYPES,
)
from app.services.storage import ObjectNotFoundError, Storage

if TYPE_CHECKING:
    from app.services.jobs import JobContext, MaintenanceContext

# The upload chunk size is settings.media_upload_chunk_bytes (routes/media.py).
SNIFF_BYTES = 64
# Pending uploads without any activity for this long are purged by the worker.
ABANDONED_UPLOAD_RETENTION = timedelta(hours=24)
PURGE_BATCH_SIZE = 200
# Progress of the processing job once the checksum is verified (the thumbnail follows).
VERIFIED_PROGRESS = 40
# Progress is reported (and cancellation checked) every this many hashed bytes.
HASH_PROGRESS_BYTES = 64 * 1024 * 1024
# Job error codes of a rejected file (its content is deleted).
VERIFICATION_ERRORS = frozenset({"checksum_mismatch", "content_type_mismatch"})

ALLOWED_CONTENT_TYPES = frozenset(
    {
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/heic",
        "image/heif",
        "image/tiff",
        "video/mp4",
        "video/quicktime",
        "video/webm",
        "audio/mpeg",
        "audio/mp4",
        "audio/aac",
        "audio/wav",
        "audio/x-wav",
        "audio/flac",
        "audio/ogg",
    }
)

SIGNED_RESOURCES = {"content": "PUT", "file": "GET", "thumbnail": "GET"}


class MediaError(Exception):
    def __init__(self, status_code: int, code: str, message: str, **extra: object) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.extra = extra


# --- Validation ---------------------------------------------------------------

_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


def sanitize_filename(name: str) -> str:
    """A display name without directories, control characters or leading dots."""
    name = unicodedata.normalize("NFC", name)
    name = re.split(r"[\\/]", name)[-1]
    name = _CONTROL.sub("", name).strip().lstrip(".").strip()
    if len(name) > 255:
        stem, dot, ext = name.rpartition(".")
        name = (stem[: 255 - len(ext) - 1] + "." + ext) if dot and len(ext) <= 16 else name[:255]
    return name or "file"


def normalize_content_type(content_type: str) -> str:
    return content_type.split(";", 1)[0].strip().lower()


def sniff_content_types(header: bytes) -> frozenset[str]:
    """The declared types compatible with the first bytes of a file (SEC-003).

    Formats sharing a container are grouped: ISO base media files (MP4,
    QuickTime, M4A) are told apart from HEIF images by their brand only.
    """
    if header.startswith(b"\xff\xd8\xff"):
        return frozenset({"image/jpeg"})
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return frozenset({"image/png"})
    if header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return frozenset({"image/webp"})
    if header[:4] == b"RIFF" and header[8:12] == b"WAVE":
        return frozenset({"audio/wav", "audio/x-wav"})
    if header[:4] in (b"II*\x00", b"MM\x00*"):
        return frozenset({"image/tiff"})
    if header[4:8] == b"ftyp":
        brand = header[8:12]
        if brand in {b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"mif1", b"msf1"}:
            return frozenset({"image/heic", "image/heif"})
        return frozenset({"video/mp4", "video/quicktime", "audio/mp4"})
    if header[4:8] in {b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot"}:
        return frozenset({"video/quicktime"})
    if header.startswith(b"\x1a\x45\xdf\xa3"):
        return frozenset({"video/webm"})
    if header.startswith(b"fLaC"):
        return frozenset({"audio/flac"})
    if header.startswith(b"OggS"):
        return frozenset({"audio/ogg"})
    if header.startswith(b"ID3"):
        return frozenset({"audio/mpeg"})
    if header.startswith(b"ADIF"):
        return frozenset({"audio/aac"})
    if len(header) >= 2 and header[0] == 0xFF and header[1] & 0xE0 == 0xE0:
        layer = (header[1] >> 1) & 0x3
        if layer == 0 and header[1] & 0xF6 == 0xF0:
            return frozenset({"audio/aac"})
        if layer != 0:
            return frozenset({"audio/mpeg"})
    return frozenset()


# --- Signed URLs (CLD-004) ----------------------------------------------------


def signature_for(
    secret: str, method: str, resource: str, media_id: uuid.UUID, expires: int
) -> str:
    message = f"{method.upper()}\n{media_id}\n{expires}\n{resource}".encode()
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


@dataclass(frozen=True)
class SignedUrl:
    url: str
    expires_at: datetime


def signed_url(
    secret: str,
    base_url: str,
    resource: str,
    media_id: uuid.UUID,
    ttl_seconds: int,
    *,
    now: float | None = None,
) -> SignedUrl:
    expires = int((now if now is not None else time.time()) + ttl_seconds)
    method = SIGNED_RESOURCES[resource]
    signature = signature_for(secret, method, resource, media_id, expires)
    path = "thumbnail/file" if resource == "thumbnail" else resource
    url = (
        f"{base_url.rstrip('/')}/api/v1/media/{media_id}/{path}"
        f"?expires={expires}&signature={signature}"
    )
    return SignedUrl(url=url, expires_at=datetime.fromtimestamp(expires, UTC))


def verify_signature(
    secret: str, resource: str, media_id: uuid.UUID, expires: str | int, signature: str
) -> bool:
    """Constant-time check of a signed URL; False when invalid or expired."""
    try:
        expires_value = int(expires)
    except (TypeError, ValueError):
        return False
    expected = signature_for(secret, SIGNED_RESOURCES[resource], resource, media_id, expires_value)
    valid = hmac.compare_digest(expected.encode(), str(signature).lower().encode())
    return valid and expires_value >= int(time.time())


# --- Records ----------------------------------------------------------------


def owner_storage_prefix(owner_id: uuid.UUID) -> str:
    """Prefix of every stored object of one owner (originals, thumbnails, partial uploads)."""
    return f"media/{owner_id.hex}"


def delete_owner_files(storage: Storage, owner_id: uuid.UUID) -> None:
    """Remove every stored object of ``owner_id``; called once the account is deleted."""
    storage.delete_prefix(owner_storage_prefix(owner_id))


def storage_key(owner_id: uuid.UUID, media_id: uuid.UUID) -> str:
    return f"media/{owner_id.hex}/{media_id.hex}/original"


def thumbnail_storage_key(owner_id: uuid.UUID, media_id: uuid.UUID) -> str:
    return f"media/{owner_id.hex}/{media_id.hex}/thumbnail.jpg"


def create_media(
    db: Session,
    *,
    owner_id: uuid.UUID,
    filename: str,
    content_type: str,
    size_bytes: int,
    checksum_sha256: str,
    project_id: uuid.UUID | None,
    max_upload_bytes: int,
) -> Media:
    content_type = normalize_content_type(content_type)
    if content_type not in ALLOWED_CONTENT_TYPES:
        raise MediaError(415, "unsupported_media_type", "This file type is not supported.")
    if size_bytes > max_upload_bytes:
        raise MediaError(
            413,
            "file_too_large",
            "The file is larger than the maximum upload size.",
            max_bytes=max_upload_bytes,
        )
    if project_id is not None:
        project = db.get(Project, project_id)
        # Another user's project is reported as missing (API_CONTRACTS.md).
        if project is None or project.owner_id != owner_id or project.deleted_at is not None:
            raise MediaError(404, "project_not_found", "The project does not exist.")
    media_id = uuid.uuid4()
    media = Media(
        id=media_id,
        owner_id=owner_id,
        project_id=project_id,
        filename=sanitize_filename(filename),
        content_type=content_type,
        size_bytes=size_bytes,
        checksum_sha256=checksum_sha256.lower(),
        status="pending_upload",
        received_bytes=0,
        storage_key=storage_key(owner_id, media_id),
        version=1,
    )
    db.add(media)
    db.flush()
    return media


def get_owned_media(db: Session, media_id: uuid.UUID, owner_id: uuid.UUID) -> Media | None:
    return db.scalar(select(Media).where(Media.id == media_id, Media.owner_id == owner_id))


def stored_size(storage: Storage, media: Media) -> int:
    try:
        return storage.size(media.storage_key)
    except ObjectNotFoundError:
        return 0


def touch(media: Media) -> None:
    media.version += 1
    media.updated_at = utcnow()


# --- Listing --------------------------------------------------------------------


def encode_cursor(media: Media) -> str:
    raw = f"{media.created_at.astimezone(UTC).isoformat()}|{media.id}"
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        created, _, ident = base64.urlsafe_b64decode(padded.encode()).decode().partition("|")
        moment = datetime.fromisoformat(created)
        if moment.tzinfo is None:
            raise ValueError("naive")
        return moment, uuid.UUID(ident)
    except (ValueError, binascii.Error, UnicodeDecodeError) as exc:
        raise MediaError(422, "invalid_cursor", "The cursor is invalid.") from exc


def list_media(
    db: Session,
    owner_id: uuid.UUID,
    *,
    project_id: uuid.UUID | None,
    limit: int,
    cursor: str | None,
    status: str | None = None,
) -> tuple[list[Media], str | None]:
    query = select(Media).where(Media.owner_id == owner_id)
    if project_id is not None:
        query = query.where(Media.project_id == project_id)
    if status is not None:
        query = query.where(Media.status == status)
    if cursor:
        created, ident = decode_cursor(cursor)
        query = query.where(
            or_(Media.created_at < created, and_(Media.created_at == created, Media.id < ident))
        )
    rows = list(
        db.scalars(query.order_by(Media.created_at.desc(), Media.id.desc()).limit(limit + 1))
    )
    next_cursor = encode_cursor(rows[limit - 1]) if len(rows) > limit else None
    return rows[:limit], next_cursor


# --- Completion (MED-017, SEC-003) ------------------------------------------------


def read_header(storage: Storage, key: str) -> bytes:
    return b"".join(storage.read_range(key, 0, SNIFF_BYTES))


def errors_of(db: Session, owner_id: uuid.UUID, media: list[Media]) -> dict[uuid.UUID, dict]:
    """The error of each failed media: the one of its latest failed processing job."""
    failed = [m.id for m in media if m.status == "failed"]
    return job_service.latest_errors(db, owner_id, failed) if failed else {}


def complete_upload(db: Session, storage: Storage, media: Media) -> uuid.UUID:
    """Check the size and magic bytes, then queue the verification and processing job.

    Reads at most SNIFF_BYTES of the file: the SHA-256 is verified by the job.
    Returns the job id.
    """
    if media.status != "pending_upload":
        raise MediaError(409, "upload_closed", "This media is not waiting for an upload.")
    media.received_bytes = stored_size(storage, media)
    if media.received_bytes != media.size_bytes:
        db.commit()
        raise MediaError(
            409,
            "upload_incomplete",
            "The upload is not complete.",
            received_bytes=media.received_bytes,
            size_bytes=media.size_bytes,
        )
    if media.content_type not in sniff_content_types(read_header(storage, media.storage_key)):
        message = "The file content does not match its declared type."
        storage.delete(media.storage_key)
        media.status = "failed"
        media.received_bytes = 0
        touch(media)
        # Recorded as a failed job, so the media keeps a readable error.
        job = job_service.record_failure(
            db,
            owner_id=media.owner_id,
            type=THUMBNAIL_JOB,
            payload={"media_id": str(media.id)},
            resource_id=media.id,
            error={"code": "content_type_mismatch", "message": message},
        )
        db.commit()
        raise MediaError(422, "content_type_mismatch", message, job_id=str(job.id))
    media.status = "processing"
    touch(media)
    job = job_service.enqueue(
        db,
        owner_id=media.owner_id,
        type=THUMBNAIL_JOB,
        payload={"media_id": str(media.id)},
        resource_id=media.id,
    )
    db.commit()
    return job.id


def verify_checksum(ctx: JobContext, media: Media) -> None:
    """SHA-256 of the stored file against the declared one, inside the processing job.

    Reports progress up to VERIFIED_PROGRESS (and honors cancellation) while
    hashing. On a mismatch the stored content is deleted and a non-retryable
    JobFailure ``checksum_mismatch`` is raised (the media becomes failed).
    """
    from app.services.jobs import JobFailure

    digest = hashlib.sha256()
    hashed = reported = 0
    try:
        for block in ctx.storage.read_range(media.storage_key):
            digest.update(block)
            hashed += len(block)
            if hashed - reported >= HASH_PROGRESS_BYTES:
                reported = hashed
                done = (VERIFIED_PROGRESS - 1) * hashed // max(1, media.size_bytes)
                ctx.progress(min(VERIFIED_PROGRESS - 1, done))
    except ObjectNotFoundError as exc:
        raise JobFailure("file_missing", "The stored file is missing.", retryable=False) from exc
    if hashed != media.size_bytes or not hmac.compare_digest(
        digest.hexdigest(), media.checksum_sha256
    ):
        ctx.check_cancelled()
        ctx.storage.delete(media.storage_key)
        raise JobFailure(
            "checksum_mismatch",
            "The file does not match its SHA-256 checksum.",
            retryable=False,
        )
    ctx.progress(VERIFIED_PROGRESS)


# --- Client-reported metadata (V3) ---------------------------------------------

METADATA_FIELDS = ("duration_ms", "width", "height")
# Statuses in which the owner's client can report metadata (the file was received).
METADATA_STATUSES = frozenset({"processing", "ready"})


def applicable_metadata(content_type: str) -> frozenset[str]:
    """The metadata fields that make sense for a type (whoever measures them)."""
    if content_type.startswith("video/"):
        return frozenset(METADATA_FIELDS)
    if content_type.startswith("image/"):
        return frozenset({"width", "height"})
    if content_type.startswith("audio/"):
        return frozenset({"duration_ms"})
    return frozenset()


def server_measured_wav(db: Session, owner_id: uuid.UUID, media: list[Media]) -> set[uuid.UUID]:
    """The WAV media whose duration was measured by the server (its processing job)."""
    candidates = [
        m.id for m in media if m.content_type in WAV_CONTENT_TYPES and m.duration_ms is not None
    ]
    if not candidates:
        return set()
    results = job_service.latest_results(db, owner_id, candidates, THUMBNAIL_JOB)
    return {ident for ident, result in results.items() if "duration_ms" in result}


def server_metadata(media: Media, wav_measured: bool) -> frozenset[str]:
    """The fields the server measures itself for this media (never set by a client)."""
    if media.content_type in PILLOW_IMAGE_TYPES:
        return frozenset({"width", "height"})
    if wav_measured:
        return frozenset({"duration_ms"})
    return frozenset()


def metadata_sources(
    db: Session, owner_id: uuid.UUID, media: list[Media]
) -> dict[uuid.UUID, MetadataSource | None]:
    """The metadata source of each media: server, client or None (derived, no column).

    Pillow images are only measured by the server; a WAV duration is the
    server's when its processing job recorded one; any other value was reported
    by the owner's client.
    """
    measured = server_measured_wav(db, owner_id, media)
    sources: dict[uuid.UUID, MetadataSource | None] = {}
    for item in media:
        if item.width is None and item.height is None and item.duration_ms is None:
            sources[item.id] = None
        elif item.content_type in PILLOW_IMAGE_TYPES or item.id in measured:
            sources[item.id] = "server"
        else:
            sources[item.id] = "client"
    return sources


def report_metadata(db: Session, media: Media, values: dict[str, int | None]) -> bool:
    """Record metadata read by the owner's client; True when something changed.

    Only ranges and consistency are checked (the server never decodes these
    formats). Raises MediaError: 409 media_not_ready (no file received yet),
    422 invalid_metadata, 422 metadata_not_applicable (field meaningless for the
    type), 409 metadata_measured_by_server (the server measures it itself).
    Does not commit.
    """
    provided = {name: value for name, value in values.items() if value is not None}
    if media.status not in METADATA_STATUSES:
        raise MediaError(409, "media_not_ready", "The file is not available yet.")
    if not provided:
        raise MediaError(422, "invalid_metadata", "Send at least one metadata field.")
    if ("width" in provided) != ("height" in provided):
        raise MediaError(422, "invalid_metadata", "Width and height must be sent together.")
    if "width" in provided and provided["width"] * provided["height"] > MAX_IMAGE_PIXELS:
        raise MediaError(
            422,
            "invalid_metadata",
            "The picture has too many pixels.",
            max_pixels=MAX_IMAGE_PIXELS,
        )
    not_applicable = sorted(set(provided) - applicable_metadata(media.content_type))
    if not_applicable:
        raise MediaError(
            422,
            "metadata_not_applicable",
            "This metadata does not apply to this type of file.",
            fields=not_applicable,
        )
    wav_measured = media.id in server_measured_wav(db, media.owner_id, [media])
    measured = sorted(set(provided) & server_metadata(media, wav_measured))
    if measured:
        raise MediaError(
            409,
            "metadata_measured_by_server",
            "The server measures this metadata itself.",
            fields=measured,
        )
    changed = False
    for name, value in provided.items():
        if getattr(media, name) != value:
            setattr(media, name, value)
            changed = True
    if changed:
        touch(media)
    return changed


# --- Deletion (MED-025) ---------------------------------------------------------


def delete_media(db: Session, storage: Storage, media: Media) -> None:
    """Delete the record, its stored file and thumbnail, and cancel its jobs; commits."""
    job_service.cancel_for_resource(db, media.id)
    keys = {media.storage_key, thumbnail_storage_key(media.owner_id, media.id)}
    if media.thumbnail_key:
        keys.add(media.thumbnail_key)
    db.delete(media)
    db.commit()
    for key in keys:
        storage.delete(key)


# --- Maintenance: abandoned uploads ------------------------------------------------


def purge_abandoned_uploads(
    db: Session,
    storage: Storage,
    *,
    retention: timedelta = ABANDONED_UPLOAD_RETENTION,
    now: datetime | None = None,
    batch_size: int = PURGE_BATCH_SIZE,
) -> int:
    """Delete pending uploads without activity for ``retention``, with their stored bytes.

    Each row is deleted only if it is still pending and still idle (a conditional
    DELETE), so an upload completed or resumed meanwhile is kept; the bytes are
    removed after the commit. Returns the number of media purged.
    """
    cutoff = (now or utcnow()) - retention
    idle = (Media.status == "pending_upload") & (Media.updated_at < cutoff)
    purged = 0
    while True:
        rows = db.execute(
            select(Media.id, Media.owner_id, Media.storage_key)
            .where(idle)
            .order_by(Media.updated_at, Media.id)
            .limit(batch_size)
        ).all()
        deleted = [
            row
            for row in rows
            if db.execute(
                delete(Media)
                .where(Media.id == row.id, idle)
                .execution_options(synchronize_session=False)
            ).rowcount
        ]
        db.commit()
        for row in deleted:
            storage.delete(row.storage_key)
            storage.delete(thumbnail_storage_key(row.owner_id, row.id))
        purged += len(deleted)
        if len(rows) < batch_size:
            return purged


@job_service.register_maintenance("media.purge_abandoned_uploads")
def purge_abandoned_uploads_task(ctx: MaintenanceContext) -> int:
    with ctx.database.sessions() as db:
        return purge_abandoned_uploads(db, ctx.storage)


# --- Download --------------------------------------------------------------------


def parse_range(header: str | None, size: int) -> tuple[int, int] | None:
    """(start, end inclusive) of a single ``bytes=`` range; None to send the whole file.

    Raises MediaError 416 when the range cannot be satisfied.
    """
    if not header:
        return None
    match = re.fullmatch(r"\s*bytes=(\d*)-(\d*)\s*", header)
    if not match or (not match.group(1) and not match.group(2)):
        return None  # Malformed or multiple ranges: ignored (RFC 9110 allows it).
    first, last = match.group(1), match.group(2)
    if first:
        start = int(first)
        end = min(int(last), size - 1) if last else size - 1
        if start >= size or (last and int(last) < start):
            raise MediaError(416, "range_not_satisfiable", "The requested range is not available.")
    else:
        suffix = int(last)
        if suffix == 0 or size == 0:
            raise MediaError(416, "range_not_satisfiable", "The requested range is not available.")
        start, end = max(0, size - suffix), size - 1
    return start, end


def content_disposition(filename: str) -> str:
    """attachment with an ASCII fallback and the RFC 5987 UTF-8 name."""
    from urllib.parse import quote

    ascii_name = unicodedata.normalize("NFKD", filename).encode("ascii", "ignore").decode("ascii")
    ascii_name = re.sub(r"[^A-Za-z0-9._ -]", "_", ascii_name).strip() or "file"
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename, safe='')}"
