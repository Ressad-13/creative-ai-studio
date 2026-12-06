"""Background jobs API (/api/v1/jobs): status, progress and cancellation (CLD-005)."""

import uuid

from fastapi import APIRouter

from app.api.deps import CurrentUser, DbSession
from app.core.errors import ApiError
from app.schemas.errors import error_responses
from app.schemas.jobs import Job
from app.services import jobs as job_service

router = APIRouter(prefix="/api/v1/jobs", tags=["jobs"])


def _owned(db: DbSession, job_id: uuid.UUID, user_id: uuid.UUID):
    job = job_service.get_owned_job(db, job_id, user_id)
    if job is None:
        raise ApiError(404, "not_found", "Job not found.")
    return job


@router.get(
    "/{job_id}",
    response_model=Job,
    responses=error_responses(401, 404),
    summary="Get a job (status, progress, result or error)",
)
def get_job(job_id: uuid.UUID, db: DbSession, user: CurrentUser) -> Job:
    return Job.model_validate(_owned(db, job_id, user.id))


@router.post(
    "/{job_id}/cancel",
    response_model=Job,
    responses=error_responses(401, 404, 409),
    summary="Cancel a queued or running job",
    description=(
        "A queued job is cancelled at once; a running job stops at its next progress "
        "checkpoint. A finished job answers 409 job_not_cancellable."
    ),
)
def cancel_job(job_id: uuid.UUID, db: DbSession, user: CurrentUser) -> Job:
    job = _owned(db, job_id, user.id)
    try:
        job_service.cancel(db, job)
    except job_service.JobNotCancellable:
        raise ApiError(
            409, "job_not_cancellable", "Only a queued or running job can be cancelled."
        ) from None
    db.commit()
    db.refresh(job)
    return Job.model_validate(job)
