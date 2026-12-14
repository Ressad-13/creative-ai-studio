"""Automation "on media import": run the owner's workflows when an image becomes ready.

An imported media becomes ``ready`` when its processing job (checksum, thumbnail;
app/services/previews.py) ends: its status changes from ``processing`` to
``ready`` in that job's transaction. A SQLAlchemy session hook sees that change
and, in the same transaction, queues one run of every workflow of the owner whose
trigger is ``media_import`` and whose graph is valid, with the media as the run's
input image. The media services are not modified (backend-media track): if the
transaction is rolled back, no run is queued.

Not triggered by:
* media a workflow saved itself (an output node), so automations never loop;
* results of AI generations;
* files the server does not decode (HEIC, RAW, video, audio): images only.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any

from sqlalchemy import event, inspect, select
from sqlalchemy.orm import Session

from app.models.media import Media

logger = logging.getLogger("app.workflows.automation")

PENDING_KEY = "workflows.imported_media"
DONE_KEY = "workflows.imported_media_done"


def _scan(session: Session) -> None:
    """Remember the media of ``session`` going from processing to ready."""
    done: set[uuid.UUID] = session.info.setdefault(DONE_KEY, set())
    pending: dict[uuid.UUID, tuple[uuid.UUID, str]] = session.info.setdefault(PENDING_KEY, {})
    for obj in list(session.dirty):
        if not isinstance(obj, Media) or obj.id in done:
            continue
        history = inspect(obj).attrs.status.history
        if "ready" in (history.added or ()) and "processing" in (history.deleted or ()):
            pending[obj.id] = (obj.owner_id, obj.content_type)


@event.listens_for(Session, "before_flush")
def _before_flush(session: Session, _context: Any, _instances: Any) -> None:
    _scan(session)


@event.listens_for(Session, "before_commit")
def _before_commit(session: Session) -> None:
    _scan(session)
    pending: dict[uuid.UUID, tuple[uuid.UUID, str]] = session.info.pop(PENDING_KEY, {})
    if not pending:
        return
    done: set[uuid.UUID] = session.info.setdefault(DONE_KEY, set())
    done.update(pending)
    for media_id, (owner_id, content_type) in pending.items():
        try:
            queue_import_runs(session, media_id, owner_id, content_type)
        except Exception:
            # An automation must never prevent an import from completing.
            logger.exception("automation on import of media %s failed", media_id)


def _clear(session: Session, *_args: Any) -> None:
    session.info.pop(PENDING_KEY, None)
    session.info.pop(DONE_KEY, None)


event.listen(Session, "after_commit", _clear)
event.listen(Session, "after_soft_rollback", _clear)


def queue_import_runs(
    session: Session, media_id: uuid.UUID, owner_id: uuid.UUID, content_type: str
) -> int:
    """Queue the owner's import automations for this media; returns how many."""
    from app.core.config import get_settings
    from app.models.generation import Generation
    from app.models.workflows import Workflow, WorkflowRunNode
    from app.services.workflows import build_run, validate
    from app.services.workflows_images import INPUT_FORMATS

    if content_type not in INPUT_FORMATS:
        return 0
    if (
        session.scalar(
            select(WorkflowRunNode.id).where(WorkflowRunNode.output_media_id == media_id).limit(1)
        )
        is not None
    ):
        return 0
    if (
        session.scalar(select(Generation.id).where(Generation.result_media_id == media_id).limit(1))
        is not None
    ):
        return 0
    workflows = session.scalars(
        select(Workflow)
        .where(Workflow.owner_id == owner_id, Workflow.trigger == "media_import")
        .order_by(Workflow.created_at, Workflow.id)
    ).all()
    if not workflows:
        return 0
    settings = get_settings()
    count = 0
    for workflow in workflows:
        validation = validate(workflow, settings)
        if not validation.valid:
            logger.info("automation %s skipped: invalid graph", workflow.id)
            continue
        build_run(session, workflow, validation, trigger="media_import", input_media_id=media_id)
        count += 1
    return count
