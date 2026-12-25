"""AI generation API (/api/v1/generations): requests, history, cancellation, engines.

No generation engine is configured by default (docs/research/studios-first-work.md,
G5 needs an owner decision): GET /engines then lists nothing and POST answers 503
generation_engine_unavailable without storing anything. Never any placeholder output.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Body, Header, Query, Response, status
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, DbSession, SettingsDep, rate_limit
from app.core.errors import ApiError
from app.models.generation import Generation as GenerationRecord
from app.models.jobs import Job
from app.schemas.errors import error_responses
from app.schemas.generation import (
    Generation,
    GenerationBatch,
    GenerationBatchCreate,
    GenerationCapabilities,
    GenerationCreate,
    GenerationEngineInfo,
    GenerationError,
    GenerationKind,
    GenerationList,
    GenerationProvider,
    GenerationProviders,
    GenerationQuota,
    GenerationStatus,
)
from app.services import generation as generation_service
from app.services import generation_providers as providers_service
from app.services.generation_engines import get_engine

router = APIRouter(prefix="/api/v1/generations", tags=["generations"])

# Per-user rate limits (requests per window, one bucket per endpoint), declared as
# endpoint parameters like app/api/routes/media.py explains.
RATE_WINDOW_SECONDS = 60
READ_LIMIT = 600
WRITE_LIMIT = 120
CREATE_LIMIT = 30


def _per_user(name: str, limit: int):
    return Annotated[
        None,
        rate_limit(
            f"generations_{name}", limit=limit, window_seconds=RATE_WINDOW_SECONDS, per="user"
        ),
    ]


CreateLimit = _per_user("create", CREATE_LIMIT)
ListLimit = _per_user("list", READ_LIMIT)
GetLimit = _per_user("get", READ_LIMIT)
CancelLimit = _per_user("cancel", WRITE_LIMIT)
EnginesLimit = _per_user("engines", READ_LIMIT)
ProvidersLimit = _per_user("providers", READ_LIMIT)
BatchLimit = _per_user("batch", CREATE_LIMIT)

IdempotencyKey = Annotated[
    str | None,
    Header(
        min_length=1,
        max_length=100,
        pattern=r"^[A-Za-z0-9_.:-]+$",
        description=(
            "Optional. A retry with the same key and the same body returns the first "
            "generation (200) instead of creating another; a different body answers 409 "
            "idempotency_key_reused."
        ),
    ),
]


def _raise(error: generation_service.GenerationError) -> None:
    raise ApiError(error.status_code, error.code, error.message, **error.extra) from error


def _owned(db: Session, generation_id: uuid.UUID, user_id: uuid.UUID) -> GenerationRecord:
    generation = generation_service.get_owned(db, generation_id, user_id)
    if generation is None:
        raise ApiError(404, "not_found", "Génération introuvable.")
    return generation


def _out(generation: GenerationRecord, job: Job | None) -> Generation:
    error = job.error if job is not None and isinstance(job.error, dict) else None
    return Generation(
        id=generation.id,
        kind=generation.kind,  # type: ignore[arg-type]
        prompt=generation.prompt,
        parameters=dict(generation.parameters or {}),
        input_media_ids=[uuid.UUID(i) for i in generation.input_media_ids or []],
        project_id=generation.project_id,
        engine=generation.engine,
        status=job.status if job is not None else "failed",  # type: ignore[arg-type]
        progress=job.progress if job is not None else 0,
        result_media_id=generation.result_media_id,
        error=(
            GenerationError(code=str(error.get("code", "")), message=str(error.get("message", "")))
            if error is not None
            else None
        ),
        job_id=generation.job_id,
        batch_id=generation.batch_id,
        created_at=generation.created_at,
        updated_at=max(generation.updated_at, job.updated_at) if job else generation.updated_at,
    )


def _list_out(db: Session, generations: list[GenerationRecord]) -> list[Generation]:
    jobs = generation_service.jobs_of(db, generations)
    return [_out(g, jobs.get(g.job_id)) for g in generations]


@router.get(
    "/engines",
    response_model=GenerationCapabilities,
    responses=error_responses(401, 429),
    summary="Which generation kinds this server can produce",
    description=(
        "available_kinds is empty when no generation engine is configured (the default): "
        "clients show that generation is not available on this server."
    ),
)
def list_engines(
    user: CurrentUser, settings: SettingsDep, _limit: EnginesLimit
) -> GenerationCapabilities:
    engine = get_engine(settings)
    kinds = generation_service.engine_kinds(engine)
    engines = [] if engine is None else [GenerationEngineInfo(name=engine.name, kinds=kinds)]  # type: ignore[arg-type]
    return GenerationCapabilities(available_kinds=kinds, engines=engines)  # type: ignore[arg-type]


@router.get(
    "/providers",
    response_model=GenerationProviders,
    responses=error_responses(401, 429),
    summary="Every known provider, its capabilities and state, and my quota",
    description=(
        "Lists the adapters this server knows (local ComfyUI, local AUTOMATIC1111, local "
        "Ollama, OpenAI-compatible) with their status. All are not_configured by default: "
        "each is enabled only by server environment variables (setup). Configured ones are "
        "probed (cached 30 s). Nothing is simulated."
    ),
)
def list_providers(db: DbSession, user: CurrentUser, _limit: ProvidersLimit) -> GenerationProviders:
    settings = providers_service.provider_settings()
    states = providers_service.provider_states(settings)
    limit = settings.generation_quota_per_day
    used = generation_service.recent_generation_count(db, user.id)
    return GenerationProviders(
        providers=[GenerationProvider(**state.__dict__) for state in states],
        selection=settings.generation_selection,  # type: ignore[arg-type]
        order=[n.strip() for n in settings.generation_provider_order.split(",") if n.strip()],
        quota=GenerationQuota(
            limit=limit if limit > 0 else None,
            used=used,
            remaining=max(0, limit - used) if limit > 0 else None,
        ),
    )


def _request_of(body: GenerationCreate) -> generation_service.GenerationRequest:
    parameters = body.parameters.model_dump(mode="json", exclude_none=True)
    if body.style_reference_ids:
        parameters["style_reference_count"] = len(body.style_reference_ids)
    return generation_service.GenerationRequest(
        kind=body.kind,
        prompt=body.prompt,
        parameters=parameters,
        input_media_ids=[*body.input_media_ids, *body.style_reference_ids],
        project_id=body.project_id,
        provider=None if body.provider in (None, providers_service.ROUTER_NAME) else body.provider,
    )


@router.post(
    "/batch",
    status_code=status.HTTP_201_CREATED,
    response_model=GenerationBatch,
    responses=error_responses(401, 404, 409, 422, 429, 503),
    summary="Request several variations of one generation",
    description=(
        "Creates count generations (1 to 4) sharing a batch_id, each with its own job and "
        "seed. Same checks as POST /api/v1/generations; the whole batch counts against the "
        "quota (429 generation_quota_exceeded) and nothing is stored when it is refused."
    ),
)
def create_generation_batch(
    body: Annotated[GenerationBatchCreate, Body()],
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: BatchLimit,
) -> GenerationBatch:
    try:
        generations = generation_service.create_generation_batch(
            db, settings, owner_id=user.id, request=_request_of(body.request), count=body.count
        )
    except generation_service.GenerationError as error:
        _raise(error)
    batch_id = generations[0].batch_id
    assert batch_id is not None
    return GenerationBatch(batch_id=batch_id, items=_list_out(db, generations))


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=Generation,
    responses={
        200: {
            "model": Generation,
            "description": "Replay of an earlier request with the same Idempotency-Key.",
        },
        **error_responses(401, 404, 409, 422, 429, 503),
    },
    summary="Request an image or video generation",
    description=(
        "Without a generation engine on this server (the default, see GET "
        "/api/v1/generations/engines), answers 503 generation_engine_unavailable and stores "
        "nothing; the same when the engine cannot produce the requested kind. Otherwise "
        "the request is stored and a job is queued (job_id): status and progress are those "
        "of the job, progress is only what the engine reports, and on success "
        "result_media_id is a new media in the caller's library (processing, then ready "
        "like an uploaded file). Inputs must be the caller's own ready media (404 "
        "media_not_found, 409 media_not_ready, 422 input_media_unsupported); project_id "
        "must be one of the caller's projects (404 project_not_found). Each user has a "
        "quota of requests per 24 hours (429 generation_quota_exceeded)."
    ),
)
def create_generation(
    body: Annotated[GenerationCreate, Body()],
    response: Response,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: CreateLimit,
    idempotency_key: IdempotencyKey = None,
) -> Generation:
    request = _request_of(body)
    try:
        generation, created = generation_service.create_generation(
            db, settings, owner_id=user.id, request=request, idempotency_key=idempotency_key
        )
    except generation_service.GenerationError as error:
        _raise(error)
    if not created:
        response.status_code = status.HTTP_200_OK
    return _list_out(db, [generation])[0]


@router.get(
    "",
    response_model=GenerationList,
    responses=error_responses(401, 422, 429),
    summary="List my generations, newest first",
    description="Optional filters, combinable with each other and with the cursor.",
)
def list_generations(
    db: DbSession,
    user: CurrentUser,
    _limit: ListLimit,
    project_id: uuid.UUID | None = None,
    batch_id: uuid.UUID | None = None,
    kind: GenerationKind | None = None,
    generation_status: Annotated[
        GenerationStatus | None, Query(alias="status", description="Only in this status.")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> GenerationList:
    try:
        items, next_cursor = generation_service.list_generations(
            db,
            user.id,
            limit=limit,
            cursor=cursor,
            project_id=project_id,
            batch_id=batch_id,
            kind=kind,
            status=generation_status,
        )
    except generation_service.GenerationError as error:
        _raise(error)
    return GenerationList(items=_list_out(db, items), next_cursor=next_cursor)


@router.get(
    "/{generation_id}",
    response_model=Generation,
    responses=error_responses(401, 404, 429),
    summary="Get a generation (status, progress, result or error)",
)
def get_generation(
    generation_id: uuid.UUID, db: DbSession, user: CurrentUser, _limit: GetLimit
) -> Generation:
    return _list_out(db, [_owned(db, generation_id, user.id)])[0]


@router.post(
    "/{generation_id}/cancel",
    response_model=Generation,
    responses=error_responses(401, 404, 409, 429),
    summary="Cancel a queued or running generation",
    description=(
        "A queued generation is cancelled at once; a running one stops at the engine's next "
        "progress checkpoint. A finished one answers 409 generation_not_cancellable."
    ),
)
def cancel_generation(
    generation_id: uuid.UUID, db: DbSession, user: CurrentUser, _limit: CancelLimit
) -> Generation:
    generation = _owned(db, generation_id, user.id)
    try:
        generation_service.cancel_generation(db, generation)
    except generation_service.GenerationError as error:
        _raise(error)
    return _list_out(db, [generation])[0]
