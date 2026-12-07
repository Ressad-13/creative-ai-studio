"""Media library: import, verification, signed URLs and deletion.

MED-016 resumable upload, MED-017 checksum, MED-025 deletion with the stored
files, SEC-003 validation (allowlist, size, magic bytes), CLD-004 signed URLs.
Independent of HTTP: the routes translate the exceptions below to responses.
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
from datetime import UTC, datetime

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.core.database import utcnow
from app.models.media import Media
from app.models.projects import Project
from app.services import jobs as job_service
from app.services.previews import THUMBNAIL_JOB
from app.services.storage import ObjectNotFoundError, Storage

# Clients may send any chunk size; this is the recommended one.
UPLOAD_CHUNK_SIZE = 8 * 1024 * 1024
SNIFF_BYTES = 64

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
) -> tuple[list[Media], str | None]:
    query = select(Media).where(Media.owner_id == owner_id)
    if project_id is not None:
        query = query.where(Media.project_id == project_id)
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


def sha256_of(storage: Storage, key: str) -> str:
    digest = hashlib.sha256()
    for block in storage.read_range(key):
        digest.update(block)
    return digest.hexdigest()


def read_header(storage: Storage, key: str) -> bytes:
    return b"".join(storage.read_range(key, 0, SNIFF_BYTES))


def _reject(db: Session, storage: Storage, media: Media, code: str, message: str) -> MediaError:
    """Mark the media failed, delete its content and commit; returns the error to raise."""
    storage.delete(media.storage_key)
    media.status = "failed"
    media.received_bytes = 0
    touch(media)
    db.commit()
    return MediaError(422, code, message)


def complete_upload(db: Session, storage: Storage, media: Media) -> uuid.UUID:
    """Verify the uploaded file and enqueue its processing; returns the job id."""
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
    if not hmac.compare_digest(sha256_of(storage, media.storage_key), media.checksum_sha256):
        raise _reject(
            db, storage, media, "checksum_mismatch", "The file does not match its SHA-256 checksum."
        )
    if media.content_type not in sniff_content_types(read_header(storage, media.storage_key)):
        raise _reject(
            db,
            storage,
            media,
            "content_type_mismatch",
            "The file content does not match its declared type.",
        )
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
