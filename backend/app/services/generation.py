"""AI generation requests (G1) and their job ``generation.run`` (G2).

Independent of HTTP: the routes translate ``GenerationError`` to responses.

* ``create_generation`` refuses the request with 503 ``generation_engine_unavailable``
  and stores nothing when no engine is configured (the default) or the engine cannot
  produce the requested kind. Otherwise it checks the inputs (the caller's own media,
  ready, of a usable type) and the project, then stores the request and queues its job
  in one transaction.
* The job calls the configured engine, checks what it returned (allowed type matching
  the file's first bytes, the requested kind, the upload size limit) and stores it as a
  new media of the owner through the media services: the media is ``processing`` and
  the usual media job verifies its checksum and makes its thumbnail, exactly like an
  uploaded file. Status and progress are the job's; progress comes only from the engine.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models.generation import GENERATION_KINDS, Generation
from app.models.jobs import Job
from app.models.media import Media
from app.models.projects import Project
from app.services import jobs as job_service
from app.services import media as media_service
from app.services.generation_engines import (
    EngineContext,
    GenerationEngine,
    GenerationEngineError,
    GenerationOutput,
    GenerationTask,
    InputMedia,
    get_engine,
)
from app.services.generation_providers import provider_settings
from app.services.jobs import JobContext, JobFailure, register_handler
from app.services.previews import THUMBNAIL_JOB

GENERATION_JOB = "generation.run"
# A generation is expensive: a failure is final unless the engine says it is retryable.
GENERATION_MAX_ATTEMPTS = 2

# Content types of inputs accepted per kind (prefixes of the media content type).
INPUT_TYPES = {"image": ("image/",), "video": ("image/", "video/")}
# Content types an engine may return per kind (subsets of the media allowlist).
OUTPUT_TYPES = {
    "image": frozenset({"image/png", "image/jpeg", "image/webp"}),
    "video": frozenset({"video/mp4", "video/webm"}),
}
EXTENSIONS = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "video/mp4": "mp4",
    "video/webm": "webm",
}

ENGINE_UNAVAILABLE_MESSAGE = "Aucun moteur de génération n'est configuré sur ce serveur."


class GenerationError(Exception):
    def __init__(self, status_code: int, code: str, message: str, **extra: object) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.extra = extra


def engine_kinds(engine: GenerationEngine | None) -> list[str]:
    """Kinds the configured engine can produce, limited to the known kinds."""
    if engine is None:
        return []
    return sorted(set(engine.kinds()) & set(GENERATION_KINDS))


def require_engine(
    settings: Settings, kind: str, request: GenerationRequest | None = None
) -> GenerationEngine:
    engine = get_engine(settings)
    if engine is None:
        raise GenerationError(503, "generation_engine_unavailable", ENGINE_UNAVAILABLE_MESSAGE)
    if kind not in engine_kinds(engine):
        raise GenerationError(
            503,
            "generation_engine_unavailable",
            f"Le moteur de génération de ce serveur ne peut pas produire de sortie {kind}.",
            kind=kind,
        )
    # The provider router can say more precisely (image-to-image, style, provider).
    reason_of = getattr(engine, "unsupported_reason", None)
    if request is not None and callable(reason_of):
        reason = reason_of(
            kind,
            inputs=len(request.input_media_ids),
            style_references=int(request.parameters.get("style_reference_count", 0) or 0),
            preferred=request.provider,
        )
        if reason is not None:
            raise GenerationError(503, "generation_engine_unavailable", reason, kind=kind)
    elif request is not None and request.provider and request.provider != engine.name:
        raise GenerationError(
            503,
            "generation_engine_unavailable",
            f"Le fournisseur {request.provider} n'est pas configuré sur ce serveur.",
            kind=kind,
        )
    return engine


def check_quota(db: Session, owner_id: uuid.UUID, count: int) -> None:
    """Refuse when the owner would exceed GENERATION_QUOTA_PER_DAY (0: no limit)."""
    limit = provider_settings().generation_quota_per_day
    if limit <= 0:
        return
    used = recent_generation_count(db, owner_id)
    if used + count > limit:
        raise GenerationError(
            429,
            "generation_quota_exceeded",
            f"Ton quota de génération est de {limit} demandes par 24 heures sur ce serveur.",
            limit=limit,
            used=used,
        )


def recent_generation_count(db: Session, owner_id: uuid.UUID) -> int:
    since = datetime.now(UTC) - timedelta(hours=24)
    return int(
        db.scalar(
            select(func.count())
            .select_from(Generation)
            .where(Generation.owner_id == owner_id, Generation.created_at >= since)
        )
        or 0
    )


# --- Create -----------------------------------------------------------------------


@dataclass(frozen=True)
class GenerationRequest:
    kind: str
    prompt: str
    parameters: dict[str, Any]
    input_media_ids: list[uuid.UUID]
    project_id: uuid.UUID | None
    # A provider the user prefers (multi-provider router); tried first.
    provider: str | None = None


def _check_project(db: Session, owner_id: uuid.UUID, project_id: uuid.UUID | None) -> None:
    if project_id is None:
        return
    project = db.get(Project, project_id)
    # Another user's project is reported as missing (API_CONTRACTS.md).
    if project is None or project.owner_id != owner_id or project.deleted_at is not None:
        raise GenerationError(404, "project_not_found", "Le projet n'existe pas.")


def _check_inputs(db: Session, owner_id: uuid.UUID, kind: str, ids: list[uuid.UUID]) -> None:
    if not ids:
        return
    found = {
        media.id: media
        for media in db.scalars(select(Media).where(Media.owner_id == owner_id, Media.id.in_(ids)))
    }
    for media_id in ids:
        media = found.get(media_id)
        if media is None:
            raise GenerationError(
                404, "media_not_found", "Un média d'entrée n'existe pas.", media_id=str(media_id)
            )
        if media.status != "ready":
            raise GenerationError(
                409, "media_not_ready", "Un média d'entrée n'est pas prêt.", media_id=str(media_id)
            )
        if not media.content_type.startswith(INPUT_TYPES[kind]):
            raise GenerationError(
                422,
                "input_media_unsupported",
                f"Ce type de média d'entrée ne peut pas servir à une génération {kind}.",
                media_id=str(media_id),
            )


def _same_request(generation: Generation, request: GenerationRequest) -> bool:
    return (
        generation.kind == request.kind
        and generation.prompt == request.prompt
        and generation.parameters == request.parameters
        and generation.input_media_ids == [str(i) for i in request.input_media_ids]
        and generation.project_id == request.project_id
    )


def _replay(
    db: Session, owner_id: uuid.UUID, key: str, request: GenerationRequest
) -> Generation | None:
    existing = db.scalar(
        select(Generation).where(Generation.owner_id == owner_id, Generation.idempotency_key == key)
    )
    if existing is not None and not _same_request(existing, request):
        raise GenerationError(
            409,
            "idempotency_key_reused",
            "Cette Idempotency-Key a servi pour une autre demande.",
        )
    return existing


def create_generation(
    db: Session,
    settings: Settings,
    *,
    owner_id: uuid.UUID,
    request: GenerationRequest,
    idempotency_key: str | None = None,
) -> tuple[Generation, bool]:
    """Store the request and queue its job; commits. Returns (generation, created).

    ``created`` is False when an earlier request with the same idempotency key is
    returned instead (nothing new is stored).
    """
    engine = require_engine(settings, request.kind, request)
    if idempotency_key is not None:
        existing = _replay(db, owner_id, idempotency_key, request)
        if existing is not None:
            return existing, False
    _check_project(db, owner_id, request.project_id)
    _check_inputs(db, owner_id, request.kind, request.input_media_ids)
    check_quota(db, owner_id, 1)
    generation = _add_generation(db, owner_id, request, engine, idempotency_key=idempotency_key)
    try:
        db.commit()
    except IntegrityError:
        # A concurrent request with the same idempotency key won the race.
        db.rollback()
        if idempotency_key is None:
            raise
        existing = _replay(db, owner_id, idempotency_key, request)
        if existing is None:
            raise
        return existing, False
    return generation, True


def _add_generation(
    db: Session,
    owner_id: uuid.UUID,
    request: GenerationRequest,
    engine: GenerationEngine,
    *,
    idempotency_key: str | None = None,
    batch_id: uuid.UUID | None = None,
) -> Generation:
    generation_id = uuid.uuid4()
    job = job_service.enqueue(
        db,
        owner_id=owner_id,
        type=GENERATION_JOB,
        payload={"generation_id": str(generation_id)},
        resource_id=generation_id,
        max_attempts=GENERATION_MAX_ATTEMPTS,
    )
    generation = Generation(
        id=generation_id,
        owner_id=owner_id,
        project_id=request.project_id,
        kind=request.kind,
        prompt=request.prompt,
        parameters=request.parameters,
        input_media_ids=[str(i) for i in request.input_media_ids],
        engine=(request.provider or engine.name)[:50],
        job_id=job.id,
        idempotency_key=idempotency_key,
        batch_id=batch_id,
    )
    db.add(generation)
    return generation


MAX_BATCH = 4


def create_generation_batch(
    db: Session,
    settings: Settings,
    *,
    owner_id: uuid.UUID,
    request: GenerationRequest,
    count: int,
) -> list[Generation]:
    """``count`` requests sharing a batch id, each with its own seed (variations); commits.

    The seed of item i is the request's seed + i when one is given, else a random
    seed chosen here and recorded, so every variation can be reproduced.
    """
    engine = require_engine(settings, request.kind, request)
    _check_project(db, owner_id, request.project_id)
    _check_inputs(db, owner_id, request.kind, request.input_media_ids)
    check_quota(db, owner_id, count)
    batch_id = uuid.uuid4()
    base_seed = request.parameters.get("seed")
    generations = []
    for index in range(count):
        seed = (
            (base_seed + index) % 2**32 if isinstance(base_seed, int) else secrets.randbelow(2**32)
        )
        item = GenerationRequest(
            kind=request.kind,
            prompt=request.prompt,
            parameters={**request.parameters, "seed": seed, "batch_index": index},
            input_media_ids=request.input_media_ids,
            project_id=request.project_id,
            provider=request.provider,
        )
        generations.append(_add_generation(db, owner_id, item, engine, batch_id=batch_id))
    db.commit()
    return generations


# --- Read -------------------------------------------------------------------------


def get_owned(db: Session, generation_id: uuid.UUID, owner_id: uuid.UUID) -> Generation | None:
    return db.scalar(
        select(Generation).where(Generation.id == generation_id, Generation.owner_id == owner_id)
    )


def jobs_of(db: Session, generations: list[Generation]) -> dict[uuid.UUID, Job]:
    ids = [g.job_id for g in generations]
    if not ids:
        return {}
    return {job.id: job for job in db.scalars(select(Job).where(Job.id.in_(ids)))}


def encode_cursor(generation: Generation) -> str:
    raw = f"{generation.created_at.astimezone(UTC).isoformat()}|{generation.id}"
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
        raise GenerationError(422, "invalid_cursor", "Le curseur est invalide.") from exc


def list_generations(
    db: Session,
    owner_id: uuid.UUID,
    *,
    limit: int,
    cursor: str | None,
    project_id: uuid.UUID | None = None,
    kind: str | None = None,
    status: str | None = None,
    batch_id: uuid.UUID | None = None,
) -> tuple[list[Generation], str | None]:
    query = select(Generation).where(Generation.owner_id == owner_id)
    if project_id is not None:
        query = query.where(Generation.project_id == project_id)
    if batch_id is not None:
        query = query.where(Generation.batch_id == batch_id)
    if kind is not None:
        query = query.where(Generation.kind == kind)
    if status is not None:
        query = query.join(Job, Job.id == Generation.job_id).where(Job.status == status)
    if cursor:
        created, ident = decode_cursor(cursor)
        query = query.where(
            or_(
                Generation.created_at < created,
                and_(Generation.created_at == created, Generation.id < ident),
            )
        )
    rows = list(
        db.scalars(
            query.order_by(Generation.created_at.desc(), Generation.id.desc()).limit(limit + 1)
        )
    )
    next_cursor = encode_cursor(rows[limit - 1]) if len(rows) > limit else None
    return rows[:limit], next_cursor


# --- Cancel -----------------------------------------------------------------------


def cancel_generation(db: Session, generation: Generation) -> None:
    """Cancel the job of a queued or running generation; commits."""
    job = db.get(Job, generation.job_id)
    try:
        if job is None:
            raise job_service.JobNotCancellable()
        job_service.cancel(db, job)
    except job_service.JobNotCancellable:
        raise GenerationError(
            409,
            "generation_not_cancellable",
            "Seule une génération en attente ou en cours peut être annulée.",
        ) from None
    db.commit()


# --- Job: generation.run ----------------------------------------------------------


def _inputs(ctx: JobContext, generation: Generation) -> list[InputMedia]:
    inputs = []
    for raw in generation.input_media_ids:
        media = media_service.get_owned_media(ctx.db, uuid.UUID(raw), generation.owner_id)
        if media is None or media.status != "ready":
            raise JobFailure(
                "input_media_unavailable",
                "Un média d'entrée a été supprimé ou n'est plus prêt.",
                retryable=False,
            )
        key = media.storage_key
        inputs.append(
            InputMedia(
                media_id=media.id,
                content_type=media.content_type,
                width=media.width,
                height=media.height,
                duration_ms=media.duration_ms,
                open=lambda key=key: ctx.storage.open(key),
            )
        )
    return inputs


def _check_output(output: object, kind: str, settings: Settings) -> GenerationOutput:
    def invalid(message: str) -> JobFailure:
        return JobFailure("invalid_engine_output", message, retryable=False)

    if not isinstance(output, GenerationOutput) or not isinstance(output.data, bytes):
        raise invalid("Le moteur n'a renvoyé aucun fichier.")
    content_type = media_service.normalize_content_type(output.content_type)
    if content_type not in OUTPUT_TYPES[kind]:
        raise invalid(
            f"Le moteur a renvoyé un type de fichier non autorisé pour une sortie {kind}."
        )
    if not output.data:
        raise invalid("Le moteur a renvoyé un fichier vide.")
    header = output.data[: media_service.SNIFF_BYTES]
    if content_type not in media_service.sniff_content_types(header):
        raise invalid("Le résultat du moteur ne correspond pas à son type annoncé.")
    if len(output.data) > settings.media_max_upload_bytes:
        raise JobFailure(
            "output_too_large",
            "Le résultat du moteur dépasse la taille maximale d'un média.",
            retryable=False,
        )
    return output


def _project_for_result(ctx: JobContext, generation: Generation) -> uuid.UUID | None:
    """The generation's project, unless it was deleted or trashed meanwhile."""
    if generation.project_id is None:
        return None
    project = ctx.db.get(Project, generation.project_id)
    if project is None or project.deleted_at is not None:
        return None
    return project.id


def _store_result(ctx: JobContext, generation: Generation, output: GenerationOutput) -> Media:
    """A new media of the owner with the output; it then goes through the media job."""
    content_type = media_service.normalize_content_type(output.content_type)
    media = media_service.create_media(
        ctx.db,
        owner_id=generation.owner_id,
        filename=f"generation-{generation.id.hex[:12]}.{EXTENSIONS[content_type]}",
        content_type=content_type,
        size_bytes=len(output.data),
        checksum_sha256=hashlib.sha256(output.data).hexdigest(),
        project_id=_project_for_result(ctx, generation),
        max_upload_bytes=ctx.settings.media_max_upload_bytes,
    )
    media.width, media.height, media.duration_ms = output.width, output.height, output.duration_ms
    # Last cancellation check before anything is written.
    ctx.check_cancelled()
    ctx.storage.put(media.storage_key, output.data)
    media.received_bytes = media.size_bytes
    media.status = "processing"
    media_service.touch(media)
    job_service.enqueue(
        ctx.db,
        owner_id=generation.owner_id,
        type=THUMBNAIL_JOB,
        payload={"media_id": str(media.id)},
        resource_id=media.id,
    )
    return media


@register_handler(GENERATION_JOB, max_attempts=GENERATION_MAX_ATTEMPTS)
def run_generation(ctx: JobContext) -> dict[str, Any]:
    try:
        generation_id = uuid.UUID(str(ctx.payload.get("generation_id")))
    except ValueError:
        generation_id = None
    generation = ctx.db.get(Generation, generation_id) if generation_id else None
    if generation is None or generation.owner_id != ctx.owner_id:
        raise JobFailure("generation_missing", "La génération n'existe pas.", retryable=False)
    engine = get_engine(ctx.settings)
    if engine is None or generation.kind not in engine_kinds(engine):
        raise JobFailure(
            "generation_engine_unavailable", ENGINE_UNAVAILABLE_MESSAGE, retryable=False
        )
    task = GenerationTask(
        generation_id=generation.id,
        kind=generation.kind,
        prompt=generation.prompt,
        parameters=dict(generation.parameters or {}),
        inputs=_inputs(ctx, generation),
        engine=generation.engine,
    )
    try:
        output = engine.generate(
            task, EngineContext(progress=ctx.progress, check_cancelled=ctx.check_cancelled)
        )
    except GenerationEngineError as error:
        raise JobFailure(error.code, error.message, retryable=error.retryable) from error
    output = _check_output(output, generation.kind, ctx.settings)
    media = _store_result(ctx, generation, output)
    generation.result_media_id = media.id
    if output.provider:
        # The provider that really produced the result (after any fallback).
        generation.engine = output.provider[:50]
    return {"generation_id": str(generation.id), "media_id": str(media.id)}
