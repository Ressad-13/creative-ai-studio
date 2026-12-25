"""Media library API (/api/v1/media): import, upload, download, thumbnails, deletion,
client-reported metadata.

Uploads and downloads go through short-lived signed URLs (CLD-004), like
presigned object storage URLs: they need no bearer token, and the signature
(HMAC-SHA256 with the server secret over the method, the media id, the expiry
and the resource) is compared in constant time.
"""

import uuid
from collections.abc import AsyncIterator, Iterator
from typing import Annotated, Any

from fastapi import APIRouter, Header, Query, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
from starlette.requests import ClientDisconnect

from app.api.deps import CurrentUser, DbSession, SettingsDep, rate_limit
from app.core.config import Settings
from app.core.errors import ApiError
from app.models.media import Media as MediaRecord
from app.schemas.errors import error_responses
from app.schemas.media import (
    Media,
    MediaCompleted,
    MediaCreate,
    MediaCreated,
    MediaFailure,
    MediaKind,
    MediaList,
    MediaMetadataUpdate,
    MediaSort,
    MediaStatus,
    SignedLink,
    UploadProgress,
    UploadStatus,
    UploadTarget,
)
from app.services import media as media_service
from app.services.media import MediaError
from app.services.storage import OffsetMismatchError, Storage, get_storage

router = APIRouter(prefix="/api/v1/media", tags=["media"])

# Rate limits (requests per window, one bucket per endpoint). Authenticated routes
# count per signed-in user; the signed-URL routes count per client IP, with a high
# limit since a chunked upload or a gallery of thumbnails sends many requests.
RATE_WINDOW_SECONDS = 60
READ_LIMIT = 600
WRITE_LIMIT = 120
CREATE_LIMIT = 60
SIGNED_URL_LIMIT = 2400


def _per_user(name: str, limit: int):
    """A per-user limit, declared as an endpoint parameter (``_limit: UserLimit(...)``).

    Not in ``dependencies=[...]``: tests/test_security_rate_limits.py (quality track)
    exercises those with unauthenticated requests, which per-user limits answer
    with 401 before counting. tests/test_media_rate_limits.py covers these.
    """
    return Annotated[
        None,
        rate_limit(f"media_{name}", limit=limit, window_seconds=RATE_WINDOW_SECONDS, per="user"),
    ]


def _per_ip(name: str):
    return rate_limit(
        f"media_{name}", limit=SIGNED_URL_LIMIT, window_seconds=RATE_WINDOW_SECONDS, per="ip"
    )


CreateLimit = _per_user("create", CREATE_LIMIT)
ListLimit = _per_user("list", READ_LIMIT)
GetLimit = _per_user("get", READ_LIMIT)
DeleteLimit = _per_user("delete", WRITE_LIMIT)
UploadStatusLimit = _per_user("upload_status", READ_LIMIT)
CompleteLimit = _per_user("complete", WRITE_LIMIT)
DownloadLinkLimit = _per_user("download_link", READ_LIMIT)
ThumbnailLinkLimit = _per_user("thumbnail_link", READ_LIMIT)
MetadataLimit = _per_user("metadata", WRITE_LIMIT)


# Bytes buffered before each write to storage while streaming an upload.
WRITE_BUFFER_BYTES = 1024 * 1024

BINARY = {"schema": {"type": "string", "format": "binary"}}
FILE_RESPONSES: dict[int | str, dict[str, Any]] = {
    200: {"description": "The whole file.", "content": {"application/octet-stream": BINARY}},
    206: {"description": "The requested range.", "content": {"application/octet-stream": BINARY}},
}

Expires = Annotated[str, Query(description="Expiry of the signed URL (Unix time).")]
Signature = Annotated[str, Query(max_length=128, description="HMAC-SHA256 signature (hex).")]


def _secret(request: Request) -> str:
    return request.app.state.secret_key.get_secret_value()


def _storage(settings: Settings) -> Storage:
    return get_storage(settings)


def _raise(error: MediaError) -> None:
    raise ApiError(error.status_code, error.code, error.message, **error.extra) from error


def _not_found() -> ApiError:
    return ApiError(404, "not_found", "Média introuvable.")


def _owned(
    db: Session, media_id: uuid.UUID, user_id: uuid.UUID, *, for_update: bool = False
) -> MediaRecord:
    media = media_service.get_owned_media(db, media_id, user_id, for_update=for_update)
    if media is None:
        raise _not_found()
    return media


def _check_signature(
    request: Request, resource: str, media_id: uuid.UUID, expires: str, signature: str
) -> None:
    if not media_service.verify_signature(_secret(request), resource, media_id, expires, signature):
        raise ApiError(403, "invalid_signature", "Le lien signé est invalide ou a expiré.")


def _upload_target(request: Request, settings: Settings, media: MediaRecord) -> UploadTarget:
    link = media_service.signed_url(
        _secret(request),
        settings.public_api_url,
        "content",
        media.id,
        settings.signed_url_ttl_seconds,
    )
    return UploadTarget(
        url=link.url,
        method="PUT",
        expires_at=link.expires_at,
        chunk_size=settings.media_upload_chunk_bytes,
    )


def _media_out(db: Session, media: MediaRecord) -> Media:
    return _media_list_out(db, media.owner_id, [media])[0]


def _media_list_out(db: Session, owner_id: uuid.UUID, items: list[MediaRecord]) -> list[Media]:
    errors = media_service.errors_of(db, owner_id, items)
    sources = media_service.metadata_sources(db, owner_id, items)
    out = []
    for item in items:
        media = Media.model_validate(item)
        media.metadata_source = sources.get(item.id)
        error = errors.get(item.id)
        if error is not None:
            media.error = MediaFailure(
                code=str(error.get("code", "")), message=str(error.get("message", ""))
            )
        out.append(media)
    return out


def _link(request: Request, settings: Settings, resource: str, media: MediaRecord) -> SignedLink:
    link = media_service.signed_url(
        _secret(request),
        settings.public_api_url,
        resource,
        media.id,
        settings.signed_url_ttl_seconds,
    )
    return SignedLink(url=link.url, expires_at=link.expires_at)


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=MediaCreated,
    responses=error_responses(401, 404, 413, 415, 429),
    summary="Declare a media file and get its signed upload URL",
)
def create_media(
    body: MediaCreate,
    request: Request,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: CreateLimit,
) -> MediaCreated:
    try:
        media = media_service.create_media(
            db,
            owner_id=user.id,
            filename=body.filename,
            content_type=body.content_type,
            size_bytes=body.size_bytes,
            checksum_sha256=body.checksum_sha256,
            project_id=body.project_id,
            max_upload_bytes=settings.media_max_upload_bytes,
        )
    except MediaError as error:
        _raise(error)
    db.commit()
    return MediaCreated(
        media=_media_out(db, media), upload=_upload_target(request, settings, media)
    )


@router.get(
    "",
    response_model=MediaList,
    responses=error_responses(401, 422, 429),
    summary="List my media, newest first by default",
    description=(
        "Optional filters, combinable with each other and with the cursor: project_id, "
        "status (for example status=pending_upload to resume uploads after a reload), q "
        "(filename contains, case-insensitive; % and _ are taken literally) and kind "
        "(image, video or audio, from content_type). sort orders the page: created_desc "
        "(default, newest first), created_asc, name_asc, name_desc (case-insensitive), "
        "size_desc, size_asc; ties are ordered by id. next_cursor encodes the sort and its "
        "key: send it back with the same sort and filters (422 cursor_sort_mismatch for a "
        "cursor of another sort, 422 invalid_cursor for a malformed one)."
    ),
)
def list_media(
    db: DbSession,
    user: CurrentUser,
    _limit: ListLimit,
    project_id: uuid.UUID | None = None,
    media_status: Annotated[
        MediaStatus | None, Query(alias="status", description="Only media in this status.")
    ] = None,
    q: Annotated[
        str | None,
        Query(
            max_length=media_service.MAX_SEARCH_LENGTH,
            description="Only media whose filename contains this text (case-insensitive).",
        ),
    ] = None,
    kind: Annotated[
        MediaKind | None, Query(description="Only images, videos or audio files.")
    ] = None,
    sort: Annotated[MediaSort, Query(description="Sort order.")] = "created_desc",
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    cursor: Annotated[str | None, Query(max_length=2048)] = None,
) -> MediaList:
    try:
        items, next_cursor = media_service.list_media(
            db,
            user.id,
            project_id=project_id,
            status=media_status,
            q=q,
            kind=kind,
            sort=sort,
            limit=limit,
            cursor=cursor,
        )
    except MediaError as error:
        _raise(error)
    return MediaList(items=_media_list_out(db, user.id, items), next_cursor=next_cursor)


@router.get(
    "/{media_id}",
    response_model=Media,
    responses=error_responses(401, 404, 429),
    summary="Get a media",
)
def get_media(media_id: uuid.UUID, db: DbSession, user: CurrentUser, _limit: GetLimit) -> Media:
    return _media_out(db, _owned(db, media_id, user.id))


IfMatch = Annotated[
    str | None,
    Header(
        alias="If-Match",
        description=(
            'Expected media version, e.g. 3 or "3"; else no check. 422 invalid_if_match when '
            "it is not a version number, 409 version_conflict when outdated."
        ),
    ),
]


def _expected_version(if_match: str | None) -> int | None:
    try:
        return media_service.parse_if_match(if_match)
    except MediaError as error:
        _raise(error)
    return None


@router.delete(
    "/{media_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    responses=error_responses(401, 404, 409, 422, 429),
    summary="Delete a media, its stored file and its thumbnail",
)
def delete_media(
    media_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: DeleteLimit,
    if_match: IfMatch = None,
) -> Response:
    expected = _expected_version(if_match)
    media = _owned(db, media_id, user.id)
    try:
        media_service.check_version(media, expected)
        media_service.delete_media(db, _storage(settings), media, expected_version=expected)
    except MediaError as error:
        _raise(error)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch(
    "/{media_id}/metadata",
    response_model=Media,
    responses=error_responses(401, 404, 409, 422, 429),
    summary="Report the duration and dimensions read by the client",
    description=(
        "Owner only. The client reports what it read while decoding the file on the device "
        "(the server never decodes H.264, HEVC, AAC or HEIC): duration_ms for video and "
        "audio, width and height (together) for video and HEIC/HEIF images. Omitted or "
        "null fields are unchanged. Only ranges are checked: 1 ms to 24 hours, 1 to 65535 "
        "pixels per side and at most 100 million pixels (422 validation_error or "
        "invalid_metadata). 422 metadata_not_applicable for a field meaningless for the "
        "type (with fields); 409 metadata_measured_by_server for a value the server measures "
        "itself (width and height of JPEG, PNG, WebP and TIFF images, the duration of a WAV "
        "file read by the server), never overwritten; 409 media_not_ready before the upload "
        "is complete; 409 version_conflict when If-Match is outdated. A change increments "
        "the version and sets metadata_source to client."
    ),
)
def report_metadata(
    media_id: uuid.UUID,
    body: MediaMetadataUpdate,
    db: DbSession,
    user: CurrentUser,
    _limit: MetadataLimit,
    if_match: IfMatch = None,
) -> Media:
    expected = _expected_version(if_match)
    # Locked until the commit: a processing job finishing meanwhile waits, then
    # bumps the version from this change (app/services/previews.py).
    media = _owned(db, media_id, user.id, for_update=True)
    try:
        media_service.check_version(media, expected)
        changed = media_service.report_metadata(db, media, body.model_dump())
    except MediaError as error:
        _raise(error)
    if changed:
        db.commit()
    else:
        db.rollback()  # release the row lock
    return _media_out(db, media)


# --- Upload (MED-016, PRF-011) ---------------------------------------------------


def _parse_content_range(header: str, size: int) -> tuple[int, int]:
    """(start, end exclusive) of ``bytes <start>-<end>/<total>``."""
    import re

    match = re.fullmatch(r"\s*bytes\s+(\d+)-(\d+)/(\d+|\*)\s*", header)
    if not match:
        raise ApiError(
            400,
            "invalid_content_range",
            ("Content-Range doit être de la forme bytes début-fin/total."),
        )
    start, end = int(match.group(1)), int(match.group(2))
    total = match.group(3)
    if end < start:
        raise ApiError(400, "invalid_content_range", "La fin de Content-Range est avant son début.")
    if total != "*" and int(total) != size:
        if int(total) > size:
            raise ApiError(413, "file_too_large", "L'envoi dépasse la taille annoncée.")
        raise ApiError(
            400, "invalid_content_range", ("Le total de Content-Range diffère de size_bytes.")
        )
    if end >= size:
        raise ApiError(413, "file_too_large", "L'envoi dépasse la taille annoncée.")
    return start, end + 1


class _LimitExceeded(Exception):
    def __init__(self, reason: str) -> None:
        self.reason = reason  # "size", "range" or "chunk"


def _chunk_too_large(chunk_bytes: int, received_bytes: int) -> ApiError:
    return ApiError(
        413,
        "chunk_too_large",
        "Le corps de la requête dépasse la taille d'un morceau d'envoi.",
        chunk_size=chunk_bytes,
        received_bytes=received_bytes,
    )


async def _stream_to_storage(
    storage: Storage,
    key: str,
    offset: int,
    limit: int,
    size: int,
    chunks: AsyncIterator[bytes],
    *,
    chunk_end: int | None = None,
) -> int:
    """Append the body to storage in bounded buffers; returns the new end offset.

    Bytes beyond ``limit`` (the declared range) or ``chunk_end`` (the chunk size)
    are never written. On a disconnection or an oversized body, what was
    received before is flushed and kept.
    """
    if chunk_end is not None and chunk_end < limit:
        limit, reason = chunk_end, "chunk"
    else:
        reason = "size" if limit >= size else "range"
    position = offset
    buffer = bytearray()

    async def flush() -> None:
        nonlocal position
        if buffer:
            position = await run_in_threadpool(storage.append, key, position, bytes(buffer))
            buffer.clear()

    try:
        async for chunk in chunks:
            if not chunk:
                continue
            allowed = limit - position - len(buffer)
            if len(chunk) > allowed:
                # Keep the bytes within the limit, refuse the rest.
                buffer.extend(chunk[: max(0, allowed)])
                await flush()
                raise _LimitExceeded(reason)
            buffer.extend(chunk)
            if len(buffer) >= WRITE_BUFFER_BYTES:
                await flush()
    except ClientDisconnect:
        await flush()
        raise
    await flush()
    return position


@router.put(
    "/{media_id}/content",
    response_model=UploadProgress,
    dependencies=[_per_ip("content")],
    responses=error_responses(400, 403, 404, 409, 413, 429),
    summary="Upload the file or one chunk of it (signed URL)",
    description=(
        "Signed URL from POST /api/v1/media or GET /api/v1/media/{id}/upload-status; no bearer "
        "token. Send the bytes as the body, with Content-Range: bytes <start>-<end>/<total> for "
        "a chunk (a whole file may omit it). <start> must equal received_bytes, otherwise 409 "
        "offset_mismatch with received_bytes; bytes beyond size_bytes answer 413 "
        "file_too_large, and a request body larger than the upload target's chunk_size "
        "answers 413 chunk_too_large (the bytes within chunk_size are kept)."
    ),
    openapi_extra={
        "requestBody": {"required": True, "content": {"application/octet-stream": BINARY}}
    },
)
async def upload_content(
    media_id: uuid.UUID,
    request: Request,
    db: DbSession,
    settings: SettingsDep,
    expires: Expires,
    signature: Signature,
    content_range: Annotated[str | None, Header()] = None,
    content_length: Annotated[int | None, Header(ge=0)] = None,
) -> UploadProgress:
    _check_signature(request, "content", media_id, expires, signature)
    media = db.get(MediaRecord, media_id)
    if media is None:
        raise _not_found()
    if media.status != "pending_upload":
        raise ApiError(409, "upload_closed", "Ce média n'attend pas d'envoi.")
    storage = _storage(settings)
    # The stored size is the truth (a previous request may have been interrupted).
    media.received_bytes = await run_in_threadpool(media_service.stored_size, storage, media)
    if content_range:
        start, limit = _parse_content_range(content_range, media.size_bytes)
    else:
        start, limit = 0, media.size_bytes
    if start != media.received_bytes:
        db.commit()
        raise ApiError(
            409,
            "offset_mismatch",
            "Le morceau ne commence pas à la taille déjà reçue.",
            received_bytes=media.received_bytes,
        )
    if content_length is not None and start + content_length > media.size_bytes:
        raise ApiError(413, "file_too_large", "L'envoi dépasse la taille annoncée.")
    chunk_bytes = settings.media_upload_chunk_bytes
    if (content_length is not None and content_length > chunk_bytes) or (
        content_range and limit - start > chunk_bytes
    ):
        raise _chunk_too_large(chunk_bytes, media.received_bytes)

    def save(position: int) -> None:
        media.received_bytes = position
        db.commit()

    try:
        position = await _stream_to_storage(
            storage,
            media.storage_key,
            start,
            limit,
            media.size_bytes,
            request.stream(),
            chunk_end=start + chunk_bytes,
        )
    except ClientDisconnect:
        save(await run_in_threadpool(media_service.stored_size, storage, media))
        return UploadProgress(received_bytes=media.received_bytes)
    except _LimitExceeded as exceeded:
        save(await run_in_threadpool(media_service.stored_size, storage, media))
        if exceeded.reason == "chunk":
            raise _chunk_too_large(chunk_bytes, media.received_bytes) from None
        if exceeded.reason == "size":
            raise ApiError(
                413,
                "file_too_large",
                "L'envoi dépasse la taille annoncée.",
                received_bytes=media.received_bytes,
            ) from None
        raise ApiError(
            400,
            "invalid_content_range",
            "Le corps est plus long que son Content-Range.",
            received_bytes=media.received_bytes,
        ) from None
    except OffsetMismatchError as mismatch:
        save(mismatch.actual)
        raise ApiError(
            409,
            "offset_mismatch",
            "Le morceau ne commence pas à la taille déjà reçue.",
            received_bytes=mismatch.actual,
        ) from None
    save(position)
    return UploadProgress(received_bytes=position)


@router.get(
    "/{media_id}/upload-status",
    response_model=UploadStatus,
    responses=error_responses(401, 404, 429),
    summary="Bytes received so far, to resume an interrupted upload",
    description=(
        "Owner only. While the media is pending_upload, also returns a fresh signed upload "
        "target, so a client can resume with the media id alone (for example after a page "
        "reload, from GET /api/v1/media?status=pending_upload)."
    ),
)
def upload_status(
    media_id: uuid.UUID,
    request: Request,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: UploadStatusLimit,
) -> UploadStatus:
    media = _owned(db, media_id, user.id)
    upload = None
    if media.status == "pending_upload":
        received = media_service.stored_size(_storage(settings), media)
        if received != media.received_bytes:
            media.received_bytes = received
            db.commit()
        upload = _upload_target(request, settings, media)
    return UploadStatus(
        received_bytes=media.received_bytes, size_bytes=media.size_bytes, upload=upload
    )


@router.post(
    "/{media_id}/complete",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=MediaCompleted,
    responses=error_responses(401, 404, 409, 422, 429),
    summary="Close the upload and start its verification and processing",
    description=(
        "Bounded: checks that every byte was received (409 upload_incomplete) and the file "
        "signature against the declared type (422 content_type_mismatch, with job_id; the "
        "file is deleted and the media marked failed). Then the media becomes processing and "
        "a job is queued (job_id): it verifies the SHA-256 checksum of the whole file, then "
        "makes the thumbnail. A checksum mismatch makes the job failed with error code "
        "checksum_mismatch, the media failed with the same error, and deletes the file."
    ),
)
def complete_upload(
    media_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: CompleteLimit,
) -> MediaCompleted:
    # Locked: two concurrent completions never queue two processing jobs.
    media = _owned(db, media_id, user.id, for_update=True)
    try:
        job_id = media_service.complete_upload(db, _storage(settings), media)
    except MediaError as error:
        _raise(error)
    return MediaCompleted(media=_media_out(db, media), job_id=job_id)


# --- Download and thumbnails (CLD-004, CLD-006) ----------------------------------


def _require_content(media: MediaRecord) -> None:
    if media.status not in ("processing", "ready"):
        raise ApiError(409, "media_not_ready", "Le fichier n'est pas encore disponible.")


@router.get(
    "/{media_id}/download",
    response_model=SignedLink,
    responses=error_responses(401, 404, 409, 429),
    summary="Signed URL to download the original file",
)
def download_link(
    media_id: uuid.UUID,
    request: Request,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: DownloadLinkLimit,
) -> SignedLink:
    media = _owned(db, media_id, user.id)
    _require_content(media)
    return _link(request, settings, "file", media)


@router.get(
    "/{media_id}/thumbnail",
    response_model=SignedLink,
    responses=error_responses(401, 404, 429),
    summary="Signed URL to the JPEG thumbnail",
    description="404 thumbnail_not_ready until a thumbnail exists (never for video or audio yet).",
)
def thumbnail_link(
    media_id: uuid.UUID,
    request: Request,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: ThumbnailLinkLimit,
) -> SignedLink:
    media = _owned(db, media_id, user.id)
    if not media.thumbnail_available:
        raise ApiError(404, "thumbnail_not_ready", "La miniature n'est pas disponible.")
    return _link(request, settings, "thumbnail", media)


def _serve(
    storage: Storage,
    key: str,
    size: int,
    content_type: str,
    disposition: str,
    range_header: str | None,
) -> Response:
    try:
        byte_range = media_service.parse_range(range_header, size)
    except MediaError as error:
        raise ApiError(
            416, error.code, error.message, headers={"Content-Range": f"bytes */{size}"}
        ) from error
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Disposition": disposition,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
    }
    if byte_range is None:
        start, length, status_code = 0, size, 200
    else:
        start, end = byte_range
        length, status_code = end - start + 1, 206
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    headers["Content-Length"] = str(length)
    body: Iterator[bytes] = storage.read_range(key, start, length)
    return StreamingResponse(
        body, status_code=status_code, media_type=content_type, headers=headers
    )


@router.get(
    "/{media_id}/file",
    response_class=Response,
    dependencies=[_per_ip("file")],
    responses={**FILE_RESPONSES, **error_responses(403, 404, 409, 416, 429)},
    summary="The original file (signed URL, Range supported)",
)
def media_file(
    media_id: uuid.UUID,
    request: Request,
    db: DbSession,
    settings: SettingsDep,
    expires: Expires,
    signature: Signature,
    range_header: Annotated[str | None, Header(alias="Range")] = None,
) -> Response:
    _check_signature(request, "file", media_id, expires, signature)
    media = db.get(MediaRecord, media_id)
    if media is None:
        raise _not_found()
    _require_content(media)
    storage = _storage(settings)
    size = media_service.stored_size(storage, media)
    if size != media.size_bytes:
        raise _not_found()
    return _serve(
        storage,
        media.storage_key,
        size,
        media.content_type,
        media_service.content_disposition(media.filename),
        range_header,
    )


@router.get(
    "/{media_id}/thumbnail/file",
    response_class=Response,
    responses={
        200: {"description": "JPEG thumbnail.", "content": {"image/jpeg": BINARY}},
        206: {"description": "The requested range.", "content": {"image/jpeg": BINARY}},
        **error_responses(403, 404, 416, 429),
    },
    dependencies=[_per_ip("thumbnail_file")],
    summary="The JPEG thumbnail (signed URL)",
)
def thumbnail_file(
    media_id: uuid.UUID,
    request: Request,
    db: DbSession,
    settings: SettingsDep,
    expires: Expires,
    signature: Signature,
    range_header: Annotated[str | None, Header(alias="Range")] = None,
) -> Response:
    _check_signature(request, "thumbnail", media_id, expires, signature)
    media = db.get(MediaRecord, media_id)
    if media is None or media.thumbnail_key is None:
        raise ApiError(404, "thumbnail_not_ready", "La miniature n'est pas disponible.")
    storage = _storage(settings)
    if not storage.exists(media.thumbnail_key):
        raise ApiError(404, "thumbnail_not_ready", "La miniature n'est pas disponible.")
    return _serve(
        storage,
        media.thumbnail_key,
        storage.size(media.thumbnail_key),
        "image/jpeg",
        'inline; filename="thumbnail.jpg"',
        range_header,
    )
