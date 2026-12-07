"""Job worker: ``python -m app.workers.jobs`` (from backend/).

Polls the database queue (app/services/jobs.py), runs one job at a time and
stops gracefully on SIGTERM or SIGINT: the running job finishes first. Several
workers can run side by side; they never claim the same job.

Between jobs, the worker also runs the maintenance tasks
(app/services/jobs.py ``register_maintenance``, e.g. the purge of abandoned
uploads) at start and then every ``--maintenance-interval`` seconds (0 disables).
"""

from __future__ import annotations

import argparse
import logging
import os
import signal
import socket
import threading
import time
import uuid
from collections.abc import Callable

from app.core.config import Settings, get_settings
from app.core.database import Database
from app.services import jobs as job_service
from app.services.storage import Storage

logger = logging.getLogger("app.workers.jobs")

DEFAULT_POLL_INTERVAL = 2.0
# Seconds between two maintenance sweeps.
DEFAULT_MAINTENANCE_INTERVAL = 15 * 60.0


def default_worker_id() -> str:
    return f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:8]}"


def run_once(
    database: Database,
    settings: Settings,
    *,
    worker_id: str | None = None,
    storage: Storage | None = None,
    registry: job_service.Registry | None = None,
) -> tuple[uuid.UUID, str] | None:
    """Claim and run one due job; returns (job id, final status) or None if idle."""
    job_service.load_handlers()
    worker_id = worker_id or default_worker_id()
    with database.sessions() as db:
        job = job_service.claim_next(db, worker_id)
    if job is None:
        return None
    outcome = job_service.run_job(
        database, settings, job, worker_id, storage=storage, jobs=registry
    )
    logger.info("job %s (%s): %s", job.id, job.type, outcome)
    return job.id, outcome


def run_worker(
    database: Database,
    settings: Settings,
    *,
    poll_interval: float = DEFAULT_POLL_INTERVAL,
    stop: threading.Event | None = None,
    max_jobs: int | None = None,
    maintenance_interval: float = DEFAULT_MAINTENANCE_INTERVAL,
    maintenance: job_service.MaintenanceRegistry | None = None,
    clock: Callable[[], float] = time.monotonic,
) -> int:
    """Run jobs until ``stop`` is set (or ``max_jobs`` ran); returns the number run.

    The maintenance tasks run first, then whenever ``maintenance_interval`` seconds
    have passed since the previous sweep (never when the interval is 0).
    """
    stop = stop or threading.Event()
    worker_id = default_worker_id()
    count = 0
    next_sweep = clock()
    while not stop.is_set():
        if maintenance_interval > 0 and clock() >= next_sweep:
            next_sweep = clock() + maintenance_interval
            run_maintenance(database, settings, tasks=maintenance)
            if stop.is_set():
                break
        try:
            ran = run_once(database, settings, worker_id=worker_id)
        except Exception:
            logger.exception("worker loop error")
            ran = None
        if ran is None:
            stop.wait(poll_interval)
            continue
        count += 1
        if max_jobs is not None and count >= max_jobs:
            break
    return count


def run_maintenance(
    database: Database,
    settings: Settings,
    *,
    storage: Storage | None = None,
    tasks: job_service.MaintenanceRegistry | None = None,
) -> dict[str, int | None]:
    """One maintenance sweep (never raises: a failing task is logged)."""
    try:
        results = job_service.run_maintenance(database, settings, storage=storage, tasks=tasks)
    except Exception:
        logger.exception("maintenance sweep error")
        return {}
    logger.info("maintenance: %s", results)
    return results


def install_signal_handlers(stop: threading.Event) -> None:
    def handle(signum: int, _frame: object) -> None:
        logger.info("signal %s received: stopping after the current job", signum)
        stop.set()

    signal.signal(signal.SIGTERM, handle)
    signal.signal(signal.SIGINT, handle)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run background jobs.")
    parser.add_argument("--poll-interval", type=float, default=DEFAULT_POLL_INTERVAL)
    parser.add_argument(
        "--maintenance-interval",
        type=float,
        default=DEFAULT_MAINTENANCE_INTERVAL,
        help="Seconds between maintenance sweeps (0 disables them).",
    )
    args = parser.parse_args(argv)
    settings = get_settings()
    logging.basicConfig(
        level=settings.log_level, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )
    if not settings.database_url:
        logger.error("DATABASE_URL is not set")
        return 2
    database = Database(settings.database_url)
    stop = threading.Event()
    install_signal_handlers(stop)
    try:
        run_worker(
            database,
            settings,
            poll_interval=args.poll_interval,
            stop=stop,
            maintenance_interval=args.maintenance_interval,
        )
    finally:
        database.dispose()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
