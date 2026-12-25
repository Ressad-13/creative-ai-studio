"""Background job queue backed by the database (CLD-005, PRF-005, PRF-006).

* ``enqueue`` adds a job in the caller's transaction, so a job exists exactly
  when the change that needs it is committed.
* ``claim_next`` takes the oldest due job atomically: ``SELECT ... FOR UPDATE
  SKIP LOCKED`` on PostgreSQL (concurrent workers never take the same job and do
  not wait for each other), then a conditional UPDATE that only succeeds if the
  job is still in the state that was read. SQLite ignores FOR UPDATE but
  serializes writers, so the conditional UPDATE alone is a safe equivalent.
* A claimed job holds a lease (``locked_until``); a job whose worker died is
  claimed again once its lease has expired.
* ``run_job`` calls the handler registered for the job type. A failure is
  retried with exponential backoff until ``max_attempts``; ``JobFailure`` with
  ``retryable=False`` fails at once. Cancellation is honored: a queued job is
  cancelled immediately, a running one at its next ``JobContext.progress``
  call, and a finished handler never overwrites a cancelled status.
* Maintenance tasks (``register_maintenance``) are periodic sweeps run by the
  worker between jobs (``run_maintenance``), for example the purge of abandoned
  uploads. They are idempotent and safe to run from several workers at once.
"""

from __future__ import annotations

import importlib
import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.database import Database, utcnow
from app.models import load_all_models
from app.models.jobs import Job
from app.services.storage import Storage, get_storage

logger = logging.getLogger("app.jobs")

ACTIVE_STATUSES = ("queued", "running")
DEFAULT_MAX_ATTEMPTS = 3
BACKOFF_BASE_SECONDS = 5.0
BACKOFF_MAX_SECONDS = 15 * 60.0
LEASE_SECONDS = 15 * 60

# Modules that register job handlers; imported by load_handlers().
HANDLER_MODULES = ("app.services.previews", "app.services.generation")
# Modules that register maintenance tasks; imported by load_maintenance(). Another
# track wires its own sweep (for example the projects trash purge) by calling
# register_maintenance in its module and adding the module name here.
MAINTENANCE_MODULES = ("app.services.media", "app.services.projects_maintenance")


class JobFailure(Exception):
    """A handler error with a stable code. ``retryable=False`` skips the retries."""

    def __init__(self, code: str, message: str, *, retryable: bool = True) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable


class JobCancelled(Exception):
    """Raised inside a handler when its job has been cancelled."""


class JobNotCancellable(Exception):
    """The job is already finished."""


@dataclass
class JobContext:
    """What a handler receives: its job, a session for its work and the storage."""

    job_id: uuid.UUID
    owner_id: uuid.UUID
    payload: dict[str, Any]
    attempt: int
    db: Session
    database: Database
    settings: Settings
    storage: Storage

    def progress(self, value: int) -> None:
        """Record progress (0-100), or raise JobCancelled if the job was cancelled."""
        value = max(0, min(100, int(value)))
        with self.database.sessions() as session:
            updated = session.execute(
                update(Job)
                .where(Job.id == self.job_id, Job.status == "running")
                .values(progress=value, updated_at=utcnow())
            ).rowcount
            session.commit()
        if not updated:
            raise JobCancelled()

    def check_cancelled(self) -> None:
        with self.database.sessions() as session:
            status = session.scalar(select(Job.status).where(Job.id == self.job_id))
        if status != "running":
            raise JobCancelled()


Handler = Callable[[JobContext], dict[str, Any] | None]
Hook = Callable[[Session, Job], None]


@dataclass
class JobType:
    handler: Handler
    # Called in the transaction that cancels the job, or that marks it failed for good.
    on_cancel: Hook | None = None
    on_failure: Hook | None = None
    max_attempts: int = DEFAULT_MAX_ATTEMPTS


@dataclass
class Registry:
    types: dict[str, JobType] = field(default_factory=dict)

    def register(
        self,
        name: str,
        handler: Handler,
        *,
        on_cancel: Hook | None = None,
        on_failure: Hook | None = None,
        max_attempts: int = DEFAULT_MAX_ATTEMPTS,
    ) -> None:
        self.types[name] = JobType(handler, on_cancel, on_failure, max_attempts)

    def get(self, name: str) -> JobType | None:
        return self.types.get(name)


registry = Registry()


def register_handler(name: str, **options: Any) -> Callable[[Handler], Handler]:
    """Decorator registering a handler in the default registry."""

    def decorator(handler: Handler) -> Handler:
        registry.register(name, handler, **options)
        return handler

    return decorator


def load_handlers() -> None:
    # A worker process imports no route module: load every model first, so foreign
    # keys (media -> users, projects) resolve and their columns keep their types.
    load_all_models()
    for module in HANDLER_MODULES:
        importlib.import_module(module)


# --- Maintenance tasks ---------------------------------------------------------


@dataclass(frozen=True)
class MaintenanceContext:
    """What a maintenance task receives. It opens its own sessions and commits."""

    database: Database
    settings: Settings
    storage: Storage


# Returns a count of what it did (for the logs), or None.
MaintenanceTask = Callable[[MaintenanceContext], int | None]


@dataclass
class MaintenanceRegistry:
    tasks: dict[str, MaintenanceTask] = field(default_factory=dict)

    def register(self, name: str, task: MaintenanceTask) -> None:
        self.tasks[name] = task


maintenance_registry = MaintenanceRegistry()


def register_maintenance(name: str) -> Callable[[MaintenanceTask], MaintenanceTask]:
    """Decorator adding a periodic task to the default maintenance registry."""

    def decorator(task: MaintenanceTask) -> MaintenanceTask:
        maintenance_registry.register(name, task)
        return task

    return decorator


def load_maintenance() -> None:
    load_all_models()
    for module in MAINTENANCE_MODULES:
        importlib.import_module(module)


def run_maintenance(
    database: Database,
    settings: Settings,
    *,
    storage: Storage | None = None,
    tasks: MaintenanceRegistry | None = None,
) -> dict[str, int | None]:
    """Run every maintenance task once; a failing task is logged and the others still run.

    Returns {task name: its count, or None when it failed or reported nothing}.
    """
    if tasks is None:
        load_maintenance()
        tasks = maintenance_registry
    context = MaintenanceContext(database, settings, storage or get_storage(settings))
    results: dict[str, int | None] = {}
    for name, task in list(tasks.tasks.items()):
        try:
            results[name] = task(context)
        except Exception:
            logger.exception("Maintenance task %s failed", name)
            results[name] = None
    return results


def backoff_seconds(attempts: int) -> float:
    """Delay before retry number ``attempts`` (1, 2, ...): 5 s, 10 s, 20 s ... capped."""
    return min(BACKOFF_MAX_SECONDS, BACKOFF_BASE_SECONDS * 2 ** max(0, attempts - 1))


def enqueue(
    db: Session,
    *,
    owner_id: uuid.UUID,
    type: str,
    payload: dict[str, Any] | None = None,
    resource_id: uuid.UUID | None = None,
    max_attempts: int | None = None,
    run_after: datetime | None = None,
) -> Job:
    """Add a queued job in the caller's transaction (the caller commits)."""
    job_type = registry.get(type)
    job = Job(
        id=uuid.uuid4(),
        owner_id=owner_id,
        type=type,
        status="queued",
        progress=0,
        attempts=0,
        max_attempts=max_attempts or (job_type.max_attempts if job_type else DEFAULT_MAX_ATTEMPTS),
        resource_id=resource_id,
        payload=payload or {},
        run_after=run_after or utcnow(),
    )
    db.add(job)
    db.flush()
    return job


def record_failure(
    db: Session,
    *,
    owner_id: uuid.UUID,
    type: str,
    error: dict[str, str],
    payload: dict[str, Any] | None = None,
    resource_id: uuid.UUID | None = None,
) -> Job:
    """Add a job that already failed (a check done before queuing); the caller commits.

    It is never claimed, and it keeps the error readable like any failed job.
    """
    job = enqueue(db, owner_id=owner_id, type=type, payload=payload, resource_id=resource_id)
    job.status = "failed"
    job.error = error
    db.flush()
    return job


def latest_errors(
    db: Session, owner_id: uuid.UUID, resource_ids: list[uuid.UUID]
) -> dict[uuid.UUID, dict[str, Any]]:
    """{resource id: error of its most recent failed job} for one owner's resources."""
    rows = db.execute(
        select(Job.resource_id, Job.error)
        .where(
            Job.owner_id == owner_id,
            Job.resource_id.in_(resource_ids),
            Job.status == "failed",
        )
        .order_by(Job.updated_at.desc(), Job.created_at.desc())
    ).all()
    errors: dict[uuid.UUID, dict[str, Any]] = {}
    for resource_id, error in rows:
        if resource_id is not None and isinstance(error, dict):
            errors.setdefault(resource_id, error)
    return errors


def latest_results(
    db: Session, owner_id: uuid.UUID, resource_ids: list[uuid.UUID], type: str
) -> dict[uuid.UUID, dict[str, Any]]:
    """{resource id: result of its most recent succeeded job of ``type``} for one owner."""
    rows = db.execute(
        select(Job.resource_id, Job.result)
        .where(
            Job.owner_id == owner_id,
            Job.resource_id.in_(resource_ids),
            Job.type == type,
            Job.status == "succeeded",
        )
        .order_by(Job.updated_at.desc(), Job.created_at.desc())
    ).all()
    results: dict[uuid.UUID, dict[str, Any]] = {}
    for resource_id, result in rows:
        if resource_id is not None and isinstance(result, dict):
            results.setdefault(resource_id, result)
    return results


def get_owned_job(db: Session, job_id: uuid.UUID, owner_id: uuid.UUID) -> Job | None:
    return db.scalar(select(Job).where(Job.id == job_id, Job.owner_id == owner_id))


def cancel(db: Session, job: Job) -> Job:
    """Cancel a queued or running job (the caller commits)."""
    if job.status not in ACTIVE_STATUSES:
        raise JobNotCancellable()
    now = utcnow()
    updated = db.execute(
        update(Job)
        .where(Job.id == job.id, Job.status.in_(ACTIVE_STATUSES))
        .values(status="cancelled", locked_by=None, locked_until=None, updated_at=now)
        .execution_options(synchronize_session=False)
    ).rowcount
    db.refresh(job)
    if not updated:
        raise JobNotCancellable()
    load_handlers()
    job_type = registry.get(job.type)
    if job_type and job_type.on_cancel:
        job_type.on_cancel(db, job)
    return job


def cancel_for_resource(db: Session, resource_id: uuid.UUID) -> int:
    """Cancel every active job of a resource (for example a deleted media)."""
    jobs = db.scalars(
        select(Job).where(Job.resource_id == resource_id, Job.status.in_(ACTIVE_STATUSES))
    ).all()
    count = 0
    for job in jobs:
        try:
            cancel(db, job)
            count += 1
        except JobNotCancellable:
            pass
    return count


def claim_next(
    db: Session, worker_id: str, *, now: datetime | None = None, types: list[str] | None = None
) -> Job | None:
    """Claim the oldest due job for ``worker_id`` and commit; None when nothing is due."""
    for _ in range(10):
        moment = now or utcnow()
        query = (
            select(Job.id, Job.status, Job.attempts)
            .where(
                or_(
                    (Job.status == "queued") & (Job.run_after <= moment),
                    (Job.status == "running") & (Job.locked_until < moment),
                )
            )
            .order_by(Job.run_after, Job.created_at, Job.id)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if types:
            query = query.where(Job.type.in_(types))
        row = db.execute(query).first()
        if row is None:
            db.rollback()
            return None
        claimed = db.execute(
            update(Job)
            .where(Job.id == row.id, Job.status == row.status, Job.attempts == row.attempts)
            .values(
                status="running",
                attempts=row.attempts + 1,
                locked_by=worker_id[:100],
                locked_until=moment + timedelta(seconds=LEASE_SECONDS),
                updated_at=moment,
            )
            .execution_options(synchronize_session=False)
        ).rowcount
        db.commit()
        if claimed:
            return db.get(Job, row.id, populate_existing=True)
    return None


def _finish(db: Session, job_id: uuid.UUID, worker_id: str, **values: Any) -> bool:
    """Set the final state, unless the job was cancelled (or reclaimed) meanwhile."""
    updated = db.execute(
        update(Job)
        .where(Job.id == job_id, Job.status == "running", Job.locked_by == worker_id[:100])
        .values(locked_by=None, locked_until=None, updated_at=utcnow(), **values)
        .execution_options(synchronize_session=False)
    ).rowcount
    return bool(updated)


def run_job(
    database: Database,
    settings: Settings,
    job: Job,
    worker_id: str,
    *,
    storage: Storage | None = None,
    jobs: Registry | None = None,
) -> str:
    """Run a claimed job and record its outcome; returns the resulting status."""
    jobs = jobs or registry
    storage = storage or get_storage(settings)
    job_type = jobs.get(job.type)
    with database.sessions() as db:
        if job_type is None:
            _finish(
                db,
                job.id,
                worker_id,
                status="failed",
                error={
                    "code": "unknown_job_type",
                    "message": "Aucun traitement pour ce type de tâche.",
                },
            )
            db.commit()
            return "failed"
        context = JobContext(
            job_id=job.id,
            owner_id=job.owner_id,
            payload=dict(job.payload or {}),
            attempt=job.attempts,
            db=db,
            database=database,
            settings=settings,
            storage=storage,
        )
        try:
            result = job_type.handler(context)
        except JobCancelled:
            db.rollback()
            return "cancelled"
        except Exception as exc:
            db.rollback()
            if isinstance(exc, JobFailure):
                error = {"code": exc.code, "message": exc.message}
                retryable = exc.retryable
            else:
                logger.exception("Job %s (%s) failed", job.id, job.type)
                error = {
                    "code": "internal_error",
                    "message": "La tâche a échoué de façon inattendue.",
                }
                retryable = True
            if retryable and job.attempts < job.max_attempts:
                delay = backoff_seconds(job.attempts)
                if _finish(
                    db,
                    job.id,
                    worker_id,
                    status="queued",
                    error=error,
                    run_after=utcnow() + timedelta(seconds=delay),
                ):
                    db.commit()
                    return "queued"
                db.rollback()
                return _current_status(db, job.id)
            if _finish(db, job.id, worker_id, status="failed", error=error):
                if job_type.on_failure:
                    failed = db.get(Job, job.id, populate_existing=True)
                    assert failed is not None
                    job_type.on_failure(db, failed)
                db.commit()
                return "failed"
            db.rollback()
            return _current_status(db, job.id)
        # The handler's own changes are committed together with the final status.
        if _finish(
            db, job.id, worker_id, status="succeeded", progress=100, result=result, error=None
        ):
            db.commit()
            return "succeeded"
        db.rollback()
        return _current_status(db, job.id)


def _current_status(db: Session, job_id: uuid.UUID) -> str:
    return db.scalar(select(Job.status).where(Job.id == job_id)) or "cancelled"
