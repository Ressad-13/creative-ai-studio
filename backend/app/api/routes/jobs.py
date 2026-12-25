"""Background jobs API (/api/v1/jobs): status, progress and cancellation (CLD-005)."""

import uuid
from typing import Annotated

from fastapi import APIRouter

from app.api.deps import CurrentUser, DbSession, rate_limit
from app.core.errors import ApiError
from app.schemas.errors import error_responses
from app.schemas.jobs import Job
from app.services import jobs as job_service

router = APIRouter(prefix="/api/v1/jobs", tags=["jobs"])

# Per-user rate limits (requests per window, one bucket per endpoint). Declared as
# endpoint parameters, like app/api/routes/media.py explains.
RATE_WINDOW_SECONDS = 60
READ_LIMIT = 600
WRITE_LIMIT = 120

GetLimit = Annotated[
    None, rate_limit("jobs_get", limit=READ_LIMIT, window_seconds=RATE_WINDOW_SECONDS, per="user")
]
CancelLimit = Annotated[
    None,
    rate_limit("jobs_cancel", limit=WRITE_LIMIT, window_seconds=RATE_WINDOW_SECONDS, per="user"),
]


def _owned(db: DbSession, job_id: uuid.UUID, user_id: uuid.UUID):
    job = job_service.get_owned_job(db, job_id, user_id)
    if job is None:
        raise ApiError(404, "not_found", "Tâche introuvable.")
    return job


@router.get(
    "/{job_id}",
    response_model=Job,
    responses=error_responses(401, 404, 429),
    summary="Get a job (status, progress, result or error)",
)
def get_job(job_id: uuid.UUID, db: DbSession, user: CurrentUser, _limit: GetLimit) -> Job:
    return Job.model_validate(_owned(db, job_id, user.id))


@router.post(
    "/{job_id}/cancel",
    response_model=Job,
    responses=error_responses(401, 404, 409, 429),
    summary="Cancel a queued or running job",
    description=(
        "A queued job is cancelled at once; a running job stops at its next progress "
        "checkpoint. A finished job answers 409 job_not_cancellable."
    ),
)
def cancel_job(job_id: uuid.UUID, db: DbSession, user: CurrentUser, _limit: CancelLimit) -> Job:
    job = _owned(db, job_id, user.id)
    try:
        job_service.cancel(db, job)
    except job_service.JobNotCancellable:
        raise ApiError(
            409, "job_not_cancellable", "Seule une tâche en attente ou en cours peut être annulée."
        ) from None
    db.commit()
    db.refresh(job)
    return Job.model_validate(job)
