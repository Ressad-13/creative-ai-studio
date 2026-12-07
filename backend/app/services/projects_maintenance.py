"""Periodic maintenance of projects, run by the worker (app/services/jobs.py)."""

from __future__ import annotations

from app.services import jobs as job_service
from app.services.jobs import MaintenanceContext
from app.services.projects import TRASH_PURGE_BATCH_SIZE, purge_trash


@job_service.register_maintenance("projects.purge_trash")
def purge_trash_task(ctx: MaintenanceContext) -> int:
    """Permanently delete projects trashed longer than the retention (30 days)."""
    total = 0
    with ctx.database.sessions() as db:
        while True:
            deleted = purge_trash(db)
            db.commit()
            total += deleted
            if deleted < TRASH_PURGE_BATCH_SIZE:
                return total
