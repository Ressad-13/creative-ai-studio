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
import json
import re
import time
import unicodedata
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING

from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.orm import Session

from app.core.database import utcnow
from app.models.media import Media
from app.models.projects import Project
from app.schemas.media import RAW_CONTENT_TYPES, MediaKind, MediaSort, MetadataSource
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
        # Camera RAW: stored only, never decoded on the server (schemas/media.py).
        *RAW_CONTENT_TYPES,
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

# Types whose files start with a TIFF header.
TIFF_BASED_TYPES = frozenset(
    {
        "image/tiff",
        "image/x-adobe-dng",
        "image/x-nikon-nef",
        "image/x-sony-arw",
        "image/x-canon-cr2",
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
        # DNG, NEF, ARW and CR2 camera RAW files are TIFF containers.
        return TIFF_BASED_TYPES
    if header.startswith(b"FUJIFILMCCD-RAW"):
        return frozenset({"image/x-fuji-raf"})
    if header[4:8] == b"ftyp":
        brand = header[8:12]
        if brand == b"crx ":
            return frozenset({"image/x-canon-cr3"})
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
        raise MediaError(
            415, "unsupported_media_type", ("Ce type de fichier n'est pas pris en charge.")
        )
    if size_bytes > max_upload_bytes:
        raise MediaError(
            413,
            "file_too_large",
            "Le fichier dépasse la taille maximale d'envoi.",
            max_bytes=max_upload_bytes,
        )
    if project_id is not None:
        project = db.get(Project, project_id)
        # Another user's project is reported as missing (API_CONTRACTS.md).
        if project is None or project.owner_id != owner_id or project.deleted_at is not None:
            raise MediaError(404, "project_not_found", "Le projet n'existe pas.")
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


def get_owned_media(
    db: Session, media_id: uuid.UUID, owner_id: uuid.UUID, *, for_update: bool = False
) -> Media | None:
    """The owner's media; ``for_update`` locks its row until the transaction ends.

    Lock order: a transaction that locks both a job and its media locks the job
    first (job cancellation, deletion, the processing job), so these never deadlock.
    """
    query = select(Media).where(Media.id == media_id, Media.owner_id == owner_id)
    if for_update:
        query = query.with_for_update().execution_options(populate_existing=True)
    return db.scalar(query)


def parse_if_match(value: str | None) -> int | None:
    """The version of an If-Match header (3, "3" or W/"3"); None when absent.

    Raises MediaError 422 invalid_if_match otherwise (same rule as the projects API).
    """
    if value is None:
        return None
    text = value.strip()
    if text.startswith("W/"):
        text = text[2:]
    text = text.strip('"')
    if not text.isdigit():
        raise MediaError(
            422, "invalid_if_match", ("If-Match doit être un numéro de version du média.")
        )
    return int(text)


def check_version(media: Media, expected: int | None) -> None:
    """Optimistic concurrency: ``expected`` comes from If-Match (None: no check)."""
    if expected is not None and expected != media.version:
        raise MediaError(
            409, "version_conflict", "Le média a changé.", current_version=media.version
        )


def stored_size(storage: Storage, media: Media) -> int:
    try:
        return storage.size(media.storage_key)
    except ObjectNotFoundError:
        return 0


def touch(media: Media) -> None:
    """Record a change: the version is incremented by the database itself.

    ``version = version + 1`` is evaluated on the row being updated, so no
    change is lost even when this copy is stale (callers that check If-Match
    also hold the row lock, see get_owned_media).
    """
    if media.version is None:  # not flushed yet: a new media starts at version 1
        media.version = 1
    else:
        media.version = Media.version + 1
    media.updated_at = utcnow()


# --- Listing --------------------------------------------------------------------

DEFAULT_SORT: MediaSort = "created_desc"
# Sort order -> (sort key column, descending). Ties are broken by the id, in the
# same direction, so every order is total and cursor pagination is stable.
SORT_KEYS: dict[str, tuple[object, bool]] = {
    "created_desc": (Media.created_at, True),
    "created_asc": (Media.created_at, False),
    # Case-insensitive name order (the cursor stores the lowercased name).
    "name_asc": (func.lower(Media.filename), False),
    "name_desc": (func.lower(Media.filename), True),
    "size_desc": (Media.size_bytes, True),
    "size_asc": (Media.size_bytes, False),
}
MAX_SEARCH_LENGTH = 100


def _b64(raw: str) -> str:
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def _cursor_value(sort: str, value: object) -> object:
    if isinstance(value, datetime):
        if value.tzinfo is None:  # SQLite returns naive UTC timestamps
            value = value.replace(tzinfo=UTC)
        return value.astimezone(UTC).isoformat()
    return value


def encode_cursor(media: Media, sort: str = DEFAULT_SORT, key: object = None) -> str:
    """Opaque cursor after ``media`` for ``sort``; it records the sort and its key.

    ``key`` is the sort key as the database computed it (for names, the
    database's lower(filename)); it defaults to the media's own value. The
    newest-first cursor keeps its original format (created_at|id), so cursors
    issued before sort orders existed stay valid.
    """
    if key is None:
        key = (
            media.created_at
            if sort.startswith("created")
            else media.filename.lower()
            if sort.startswith("name")
            else media.size_bytes
        )
    value = _cursor_value(sort, key)
    if sort == DEFAULT_SORT:
        return _b64(f"{value}|{media.id}")
    return _b64(json.dumps([sort, value, str(media.id)], ensure_ascii=False))


def _invalid_cursor(exc: Exception | None = None) -> MediaError:
    error = MediaError(422, "invalid_cursor", "Le curseur est invalide.")
    error.__cause__ = exc
    return error


def _parse_moment(text: object) -> datetime:
    if not isinstance(text, str):
        raise ValueError("not a timestamp")
    moment = datetime.fromisoformat(text)
    if moment.tzinfo is None:
        raise ValueError("naive")
    return moment


def decode_cursor(cursor: str, sort: str = DEFAULT_SORT) -> tuple[object, uuid.UUID]:
    """(sort key, id) of a cursor issued for ``sort``.

    Raises MediaError 422 invalid_cursor when malformed, and 422
    cursor_sort_mismatch when it was issued for another sort order.
    """
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        raw = base64.urlsafe_b64decode(padded.encode()).decode()
        if raw.startswith("["):
            issued, value, ident = json.loads(raw)
        else:
            issued = DEFAULT_SORT
            value, _, ident = raw.partition("|")
        if issued not in SORT_KEYS:
            raise ValueError("unknown sort")
        if issued != sort:
            raise MediaError(
                422,
                "cursor_sort_mismatch",
                "Le curseur appartient à un autre ordre de tri ; reprends à la première page.",
                cursor_sort=issued,
                sort=sort,
            )
        key: object
        if sort.startswith("created"):
            key = _parse_moment(value)
        elif sort.startswith("name"):
            if not isinstance(value, str):
                raise ValueError("not a name")
            key = value
        else:
            if not isinstance(value, int) or isinstance(value, bool):
                raise ValueError("not a size")
            key = value
        return key, uuid.UUID(str(ident))
    except MediaError:
        raise
    except (ValueError, TypeError, binascii.Error, UnicodeDecodeError) as exc:
        raise _invalid_cursor(exc) from exc


def escape_like(text: str) -> str:
    """``text`` with the LIKE wildcards escaped (escape character: backslash)."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def list_media(
    db: Session,
    owner_id: uuid.UUID,
    *,
    project_id: uuid.UUID | None,
    limit: int,
    cursor: str | None,
    status: str | None = None,
    q: str | None = None,
    kind: MediaKind | None = None,
    sort: MediaSort = DEFAULT_SORT,
) -> tuple[list[Media], str | None]:
    """One page of the owner's media; returns (items, next cursor or None).

    ``q`` keeps the media whose filename contains it (case-insensitive, wildcards
    taken literally); ``kind`` keeps images, videos or audio (from content_type).
    """
    if sort not in SORT_KEYS:
        raise MediaError(422, "invalid_sort", "Cet ordre de tri n'est pas pris en charge.")
    column, descending = SORT_KEYS[sort]
    query = select(Media).where(Media.owner_id == owner_id)
    if project_id is not None:
        query = query.where(Media.project_id == project_id)
    if status is not None:
        query = query.where(Media.status == status)
    if q is not None and q.strip():
        pattern = f"%{escape_like(q.strip().lower())}%"
        query = query.where(func.lower(Media.filename).like(pattern, escape="\\"))
    if kind is not None:
        query = query.where(Media.content_type.like(f"{kind}/%"))
    if cursor:
        key, ident = decode_cursor(cursor, sort)
        if descending:
            after = or_(column < key, and_(column == key, Media.id < ident))  # type: ignore[operator]
        else:
            after = or_(column > key, and_(column == key, Media.id > ident))  # type: ignore[operator]
        query = query.where(after)
    if descending:
        order = (column.desc(), Media.id.desc())  # type: ignore[attr-defined]
    else:
        order = (column.asc(), Media.id.asc())  # type: ignore[attr-defined]
    rows = db.execute(query.add_columns(column).order_by(*order).limit(limit + 1)).all()
    next_cursor = None
    if len(rows) > limit:
        last, key = rows[limit - 1]
        next_cursor = encode_cursor(last, sort, key)
    return [row[0] for row in rows[:limit]], next_cursor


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
        raise MediaError(409, "upload_closed", "Ce média n'attend pas d'envoi.")
    media.received_bytes = stored_size(storage, media)
    if media.received_bytes != media.size_bytes:
        db.commit()
        raise MediaError(
            409,
            "upload_incomplete",
            "L'envoi n'est pas terminé.",
            received_bytes=media.received_bytes,
            size_bytes=media.size_bytes,
        )
    if media.content_type not in sniff_content_types(read_header(storage, media.storage_key)):
        message = "Le contenu du fichier ne correspond pas à son type annoncé."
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
        raise JobFailure(
            "file_missing", ("Le fichier enregistré est introuvable."), retryable=False
        ) from exc
    if hashed != media.size_bytes or not hmac.compare_digest(
        digest.hexdigest(), media.checksum_sha256
    ):
        ctx.check_cancelled()
        ctx.storage.delete(media.storage_key)
        raise JobFailure(
            "checksum_mismatch",
            "Le fichier ne correspond pas à sa somme SHA-256.",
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
        raise MediaError(409, "media_not_ready", "Le fichier n'est pas encore disponible.")
    if not provided:
        raise MediaError(422, "invalid_metadata", "Envoie au moins un champ de métadonnées.")
    if ("width" in provided) != ("height" in provided):
        raise MediaError(
            422, "invalid_metadata", ("La largeur et la hauteur doivent être envoyées ensemble.")
        )
    if "width" in provided and provided["width"] * provided["height"] > MAX_IMAGE_PIXELS:
        raise MediaError(
            422,
            "invalid_metadata",
            "L'image a trop de pixels.",
            max_pixels=MAX_IMAGE_PIXELS,
        )
    not_applicable = sorted(set(provided) - applicable_metadata(media.content_type))
    if not_applicable:
        raise MediaError(
            422,
            "metadata_not_applicable",
            "Cette métadonnée ne s'applique pas à ce type de fichier.",
            fields=not_applicable,
        )
    wav_measured = media.id in server_measured_wav(db, media.owner_id, [media])
    measured = sorted(set(provided) & server_metadata(media, wav_measured))
    if measured:
        raise MediaError(
            409,
            "metadata_measured_by_server",
            "Le serveur mesure lui-même cette métadonnée.",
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


def delete_media(
    db: Session, storage: Storage, media: Media, *, expected_version: int | None = None
) -> None:
    """Delete the record, its stored file and thumbnail, and cancel its jobs; commits.

    The jobs are cancelled first, then the media row is locked and reloaded (the
    lock order of app/services/previews.py), so ``expected_version`` (If-Match)
    is checked against the committed state, never a copy a running processing
    job changed meanwhile. Raises MediaError 409 version_conflict (nothing is
    changed) or 404 not_found when the media vanished.
    """
    job_service.cancel_for_resource(db, media.id)
    locked = get_owned_media(db, media.id, media.owner_id, for_update=True)
    if locked is None:
        db.rollback()
        raise MediaError(404, "not_found", "Média introuvable.")
    try:
        check_version(locked, expected_version)
    except MediaError:
        db.rollback()
        raise
    keys = {locked.storage_key, thumbnail_storage_key(locked.owner_id, locked.id)}
    if locked.thumbnail_key:
        keys.add(locked.thumbnail_key)
    db.delete(locked)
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


# --- Maintenance: orphaned stored objects -------------------------------------------

# Stored objects without a media row are deleted once older than this: a file is
# written before its media row is committed (a generation result), so a younger
# object may belong to a transaction still in progress.
ORPHAN_SAFETY_DELAY = timedelta(hours=24)
ORPHAN_BATCH_SIZE = 500
MEDIA_STORAGE_PREFIX = "media"
_MEDIA_OBJECT_KEY = re.compile(r"^media/([0-9a-f]{32})/([0-9a-f]{32})/[^/]+$")


def purge_orphaned_objects(
    db: Session,
    storage: Storage,
    *,
    safety_delay: timedelta = ORPHAN_SAFETY_DELAY,
    now: datetime | None = None,
    batch_size: int = ORPHAN_BATCH_SIZE,
) -> int:
    """Delete stored originals and thumbnails whose media row no longer exists.

    Covers files left by a generation cancelled between its storage write and
    its commit, by failed uploads or by a deletion interrupted after its commit.
    Only keys of the media layout (media/<owner>/<media>/<name>) last modified
    before ``now - safety_delay`` are candidates, and an object is kept whenever
    a media row with its media id exists, whatever its state. Returns the number
    of objects deleted.
    """
    cutoff = (now or utcnow()) - safety_delay
    deleted = 0
    batch: dict[uuid.UUID, list[str]] = {}

    def flush() -> int:
        if not batch:
            return 0
        existing = set(db.scalars(select(Media.id).where(Media.id.in_(list(batch)))))
        db.rollback()  # read only: release the snapshot
        count = 0
        for media_id, keys in batch.items():
            if media_id in existing:
                continue
            for key in keys:
                count += int(storage.delete(key))
        batch.clear()
        return count

    for item in storage.list_objects(MEDIA_STORAGE_PREFIX):
        match = _MEDIA_OBJECT_KEY.match(item.key)
        if match is None or item.modified_at >= cutoff:
            continue
        batch.setdefault(uuid.UUID(match.group(2)), []).append(item.key)
        if len(batch) >= batch_size:
            deleted += flush()
    return deleted + flush()


@job_service.register_maintenance("media.purge_orphaned_objects")
def purge_orphaned_objects_task(ctx: MaintenanceContext) -> int:
    with ctx.database.sessions() as db:
        return purge_orphaned_objects(db, ctx.storage)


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
            raise MediaError(
                416, "range_not_satisfiable", ("La plage demandée n'est pas disponible.")
            )
    else:
        suffix = int(last)
        if suffix == 0 or size == 0:
            raise MediaError(
                416, "range_not_satisfiable", ("La plage demandée n'est pas disponible.")
            )
        start, end = max(0, size - suffix), size - 1
    return start, end


def content_disposition(filename: str) -> str:
    """attachment with an ASCII fallback and the RFC 5987 UTF-8 name."""
    from urllib.parse import quote

    ascii_name = unicodedata.normalize("NFKD", filename).encode("ascii", "ignore").decode("ascii")
    ascii_name = re.sub(r"[^A-Za-z0-9._ -]", "_", ascii_name).strip() or "file"
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename, safe='')}"
