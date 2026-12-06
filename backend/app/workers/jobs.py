"""Job worker: ``python -m app.workers.jobs`` (from backend/).

Polls the database queue (app/services/jobs.py), runs one job at a time and
stops gracefully on SIGTERM or SIGINT: the running job finishes first. Several
workers can run side by side; they never claim the same job.
"""

from __future__ import annotations

import argparse
import logging
import os
import signal
import socket
import threading
import uuid

from app.core.config import Settings, get_settings
from app.core.database import Database
from app.services import jobs as job_service
from app.services.storage import Storage

logger = logging.getLogger("app.workers.jobs")

DEFAULT_POLL_INTERVAL = 2.0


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
) -> int:
    """Run jobs until ``stop`` is set (or ``max_jobs`` ran); returns the number run."""
    stop = stop or threading.Event()
    worker_id = default_worker_id()
    count = 0
    while not stop.is_set():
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


def install_signal_handlers(stop: threading.Event) -> None:
    def handle(signum: int, _frame: object) -> None:
        logger.info("signal %s received: stopping after the current job", signum)
        stop.set()

    signal.signal(signal.SIGTERM, handle)
    signal.signal(signal.SIGINT, handle)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run background jobs.")
    parser.add_argument("--poll-interval", type=float, default=DEFAULT_POLL_INTERVAL)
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
        run_worker(database, settings, poll_interval=args.poll_interval, stop=stop)
    finally:
        database.dispose()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
