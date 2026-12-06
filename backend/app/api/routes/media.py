"""Media library API (/api/v1/media): import, upload, download, thumbnails, deletion.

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

from app.api.deps import CurrentUser, DbSession, SettingsDep
from app.core.config import Settings
from app.core.errors import ApiError
from app.models.media import Media as MediaRecord
from app.schemas.errors import error_responses
from app.schemas.media import (
    Media,
    MediaCompleted,
    MediaCreate,
    MediaCreated,
    MediaList,
    SignedLink,
    UploadProgress,
    UploadStatus,
    UploadTarget,
)
from app.services import media as media_service
from app.services.media import MediaError
from app.services.storage import OffsetMismatchError, Storage, get_storage

router = APIRouter(prefix="/api/v1/media", tags=["media"])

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
    return ApiError(404, "not_found", "Media not found.")


def _owned(db: Session, media_id: uuid.UUID, user_id: uuid.UUID) -> MediaRecord:
    media = media_service.get_owned_media(db, media_id, user_id)
    if media is None:
        raise _not_found()
    return media


def _check_signature(
    request: Request, resource: str, media_id: uuid.UUID, expires: str, signature: str
) -> None:
    if not media_service.verify_signature(_secret(request), resource, media_id, expires, signature):
        raise ApiError(403, "invalid_signature", "The signed URL is invalid or has expired.")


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
        chunk_size=media_service.UPLOAD_CHUNK_SIZE,
    )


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
    responses=error_responses(401, 404, 413, 415),
    summary="Declare a media file and get its signed upload URL",
)
def create_media(
    body: MediaCreate,
    request: Request,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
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
        media=Media.model_validate(media), upload=_upload_target(request, settings, media)
    )


@router.get(
    "",
    response_model=MediaList,
    responses=error_responses(401),
    summary="List my media, newest first",
)
def list_media(
    db: DbSession,
    user: CurrentUser,
    project_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> MediaList:
    try:
        items, next_cursor = media_service.list_media(
            db, user.id, project_id=project_id, limit=limit, cursor=cursor
        )
    except MediaError as error:
        _raise(error)
    return MediaList(items=[Media.model_validate(m) for m in items], next_cursor=next_cursor)


@router.get(
    "/{media_id}",
    response_model=Media,
    responses=error_responses(401, 404),
    summary="Get a media",
)
def get_media(media_id: uuid.UUID, db: DbSession, user: CurrentUser) -> Media:
    return Media.model_validate(_owned(db, media_id, user.id))


@router.delete(
    "/{media_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    responses=error_responses(401, 404, 409),
    summary="Delete a media, its stored file and its thumbnail",
)
def delete_media(
    media_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    if_match: Annotated[str | None, Header(description="Expected version.")] = None,
) -> Response:
    media = _owned(db, media_id, user.id)
    if if_match is not None and if_match.strip().strip('"') != str(media.version):
        raise ApiError(
            409, "version_conflict", "The media has changed.", current_version=media.version
        )
    media_service.delete_media(db, _storage(settings), media)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Upload (MED-016, PRF-011) ---------------------------------------------------


def _parse_content_range(header: str, size: int) -> tuple[int, int]:
    """(start, end exclusive) of ``bytes <start>-<end>/<total>``."""
    import re

    match = re.fullmatch(r"\s*bytes\s+(\d+)-(\d+)/(\d+|\*)\s*", header)
    if not match:
        raise ApiError(400, "invalid_content_range", "Content-Range must be bytes start-end/total.")
    start, end = int(match.group(1)), int(match.group(2))
    total = match.group(3)
    if end < start:
        raise ApiError(400, "invalid_content_range", "Content-Range end is before its start.")
    if total != "*" and int(total) != size:
        if int(total) > size:
            raise ApiError(413, "file_too_large", "The upload exceeds the declared size.")
        raise ApiError(400, "invalid_content_range", "Content-Range total differs from size_bytes.")
    if end >= size:
        raise ApiError(413, "file_too_large", "The upload exceeds the declared size.")
    return start, end + 1


class _LimitExceeded(Exception):
    def __init__(self, beyond_size: bool) -> None:
        self.beyond_size = beyond_size


async def _stream_to_storage(
    storage: Storage, key: str, offset: int, limit: int, size: int, chunks: AsyncIterator[bytes]
) -> int:
    """Append the body to storage in bounded buffers; returns the new end offset.

    Bytes beyond ``limit`` are never written. On a disconnection or an
    oversized body, what was received before is flushed and kept.
    """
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
                raise _LimitExceeded(beyond_size=limit >= size)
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
    responses=error_responses(400, 403, 404, 409, 413),
    summary="Upload the file or one chunk of it (signed URL)",
    description=(
        "Signed URL from POST /api/v1/media or GET /api/v1/media/{id}/upload-status; no bearer "
        "token. Send the bytes as the body, with Content-Range: bytes <start>-<end>/<total> for "
        "a chunk (a whole file may omit it). <start> must equal received_bytes, otherwise 409 "
        "offset_mismatch with received_bytes; bytes beyond size_bytes answer 413."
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
        raise ApiError(409, "upload_closed", "This media is not waiting for an upload.")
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
            "The chunk does not start at the received size.",
            received_bytes=media.received_bytes,
        )
    if content_length is not None and start + content_length > media.size_bytes:
        raise ApiError(413, "file_too_large", "The upload exceeds the declared size.")

    def save(position: int) -> None:
        media.received_bytes = position
        db.commit()

    try:
        position = await _stream_to_storage(
            storage, media.storage_key, start, limit, media.size_bytes, request.stream()
        )
    except ClientDisconnect:
        save(await run_in_threadpool(media_service.stored_size, storage, media))
        return UploadProgress(received_bytes=media.received_bytes)
    except _LimitExceeded as exceeded:
        save(await run_in_threadpool(media_service.stored_size, storage, media))
        if exceeded.beyond_size:
            raise ApiError(
                413,
                "file_too_large",
                "The upload exceeds the declared size.",
                received_bytes=media.received_bytes,
            ) from None
        raise ApiError(
            400,
            "invalid_content_range",
            "The body is longer than its Content-Range.",
            received_bytes=media.received_bytes,
        ) from None
    except OffsetMismatchError as mismatch:
        save(mismatch.actual)
        raise ApiError(
            409,
            "offset_mismatch",
            "The chunk does not start at the received size.",
            received_bytes=mismatch.actual,
        ) from None
    save(position)
    return UploadProgress(received_bytes=position)


@router.get(
    "/{media_id}/upload-status",
    response_model=UploadStatus,
    responses=error_responses(401, 404),
    summary="Bytes received so far, to resume an interrupted upload",
)
def upload_status(
    media_id: uuid.UUID,
    request: Request,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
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
    responses=error_responses(401, 404, 409),
    summary="Verify the uploaded file and start its processing",
    description=(
        "Checks that every byte was received (409 upload_incomplete), the SHA-256 checksum "
        "(422 checksum_mismatch) and the file signature against the declared type (422 "
        "content_type_mismatch); a rejected file is deleted and the media marked failed. "
        "Then the media becomes processing and a thumbnail job is queued."
    ),
)
def complete_upload(
    media_id: uuid.UUID, db: DbSession, user: CurrentUser, settings: SettingsDep
) -> MediaCompleted:
    media = _owned(db, media_id, user.id)
    try:
        job_id = media_service.complete_upload(db, _storage(settings), media)
    except MediaError as error:
        _raise(error)
    return MediaCompleted(media=Media.model_validate(media), job_id=job_id)


# --- Download and thumbnails (CLD-004, CLD-006) ----------------------------------


def _require_content(media: MediaRecord) -> None:
    if media.status not in ("processing", "ready"):
        raise ApiError(409, "media_not_ready", "The file is not available yet.")


@router.get(
    "/{media_id}/download",
    response_model=SignedLink,
    responses=error_responses(401, 404, 409),
    summary="Signed URL to download the original file",
)
def download_link(
    media_id: uuid.UUID,
    request: Request,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
) -> SignedLink:
    media = _owned(db, media_id, user.id)
    _require_content(media)
    return _link(request, settings, "file", media)


@router.get(
    "/{media_id}/thumbnail",
    response_model=SignedLink,
    responses=error_responses(401, 404),
    summary="Signed URL to the JPEG thumbnail",
    description="404 thumbnail_not_ready until a thumbnail exists (never for video or audio yet).",
)
def thumbnail_link(
    media_id: uuid.UUID,
    request: Request,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
) -> SignedLink:
    media = _owned(db, media_id, user.id)
    if not media.thumbnail_available:
        raise ApiError(404, "thumbnail_not_ready", "The thumbnail is not available.")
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
    responses={**FILE_RESPONSES, **error_responses(403, 404, 409, 416)},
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
        **error_responses(403, 404, 416),
    },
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
        raise ApiError(404, "thumbnail_not_ready", "The thumbnail is not available.")
    storage = _storage(settings)
    if not storage.exists(media.thumbnail_key):
        raise ApiError(404, "thumbnail_not_ready", "The thumbnail is not available.")
    return _serve(
        storage,
        media.thumbnail_key,
        storage.size(media.thumbnail_key),
        "image/jpeg",
        'inline; filename="thumbnail.jpg"',
        range_header,
    )
