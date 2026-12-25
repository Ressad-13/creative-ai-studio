"""Workflows: CRUD per user and the lifecycle of their runs.

Independent of HTTP: the routes translate ``WorkflowError`` to responses.

* A workflow may be saved while its graph is invalid (a draft); its validation
  report is returned with it. A run is refused (422 ``workflow_invalid``) while
  the graph has an error.
* ``start_run`` stores a run with a snapshot of the graph and one state row per
  node, and queues its job (app/services/workflows_engine.py) in one transaction.
* ``resume_run`` restarts a failed or cancelled run from where it stopped: the
  nodes that succeeded keep their result, the others run again (new job,
  ``attempt`` + 1).
* ``cancel_run`` cancels the run's job through the job queue.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.database import utcnow
from app.models.jobs import Job
from app.models.media import Media
from app.models.projects import Project
from app.models.workflows import (
    Workflow,
    WorkflowRun,
    WorkflowRunLog,
    WorkflowRunNode,
)
from app.services import jobs as job_service
from app.services.storage import Storage
from app.services.workflows_engine import (
    ACTIVE_RUN_STATUSES,
    WORKFLOW_JOB,
    add_log,
    delete_run_files,
    engine_available,
)
from app.services.workflows_graph import (
    MEDIA_INPUT_NODE,
    Validation,
    validate_graph,
)
from app.services.workflows_images import INPUT_FORMATS

MAX_WORKFLOWS_PER_USER = 200
MAX_AUTOMATIONS_PER_USER = 10
MAX_ACTIVE_RUNS_PER_USER = 20
RUNS_PAGE_LIMIT = 100


class WorkflowError(Exception):
    def __init__(self, status_code: int, code: str, message: str, **extra: object) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.extra = extra


def validate(workflow: Workflow, settings: Settings) -> Validation:
    return validate_graph(
        workflow.graph, engine_available=engine_available(settings), trigger=workflow.trigger
    )


# --- Workflows ---------------------------------------------------------------------


def _check_project(db: Session, owner_id: uuid.UUID, project_id: uuid.UUID | None) -> None:
    if project_id is None:
        return
    project = db.get(Project, project_id)
    if project is None or project.owner_id != owner_id or project.deleted_at is not None:
        raise WorkflowError(404, "project_not_found", "Le projet n'existe pas.")


def _check_automations(
    db: Session, owner_id: uuid.UUID, trigger: str, exclude: uuid.UUID | None = None
) -> None:
    if trigger != "media_import":
        return
    query = select(func.count()).where(
        Workflow.owner_id == owner_id, Workflow.trigger == "media_import"
    )
    if exclude is not None:
        query = query.where(Workflow.id != exclude)
    if (db.scalar(query) or 0) >= MAX_AUTOMATIONS_PER_USER:
        raise WorkflowError(
            409,
            "too_many_automations",
            f"Au maximum {MAX_AUTOMATIONS_PER_USER} automatisations peuvent se lancer à l'import.",
        )


def create_workflow(
    db: Session,
    *,
    owner_id: uuid.UUID,
    name: str,
    description: str,
    graph: dict[str, Any],
    trigger: str,
    project_id: uuid.UUID | None,
) -> Workflow:
    count = db.scalar(select(func.count()).where(Workflow.owner_id == owner_id)) or 0
    if count >= MAX_WORKFLOWS_PER_USER:
        raise WorkflowError(
            409,
            "too_many_workflows",
            (f"Tu peux garder au maximum {MAX_WORKFLOWS_PER_USER} automatisations."),
        )
    _check_project(db, owner_id, project_id)
    _check_automations(db, owner_id, trigger)
    workflow = Workflow(
        id=uuid.uuid4(),
        owner_id=owner_id,
        name=name,
        description=description,
        graph=graph,
        trigger=trigger,
        project_id=project_id,
        version=1,
    )
    db.add(workflow)
    db.commit()
    return workflow


def get_owned(db: Session, workflow_id: uuid.UUID, owner_id: uuid.UUID) -> Workflow | None:
    return db.scalar(
        select(Workflow).where(Workflow.id == workflow_id, Workflow.owner_id == owner_id)
    )


def list_workflows(db: Session, owner_id: uuid.UUID) -> list[Workflow]:
    return list(
        db.scalars(
            select(Workflow)
            .where(Workflow.owner_id == owner_id)
            .order_by(Workflow.updated_at.desc(), Workflow.id.desc())
        )
    )


def update_workflow(
    db: Session,
    workflow: Workflow,
    *,
    expected_version: int | None,
    changes: dict[str, Any],
) -> Workflow:
    """Apply ``changes`` (name, description, graph, trigger, project_id); commits."""
    if expected_version is not None and expected_version != workflow.version:
        raise WorkflowError(
            409,
            "version_conflict",
            "L'automatisation a été modifiée ailleurs. Recharge-la avant d'enregistrer.",
            current_version=workflow.version,
        )
    if "project_id" in changes:
        _check_project(db, workflow.owner_id, changes["project_id"])
    if changes.get("trigger", workflow.trigger) != workflow.trigger:
        _check_automations(db, workflow.owner_id, changes["trigger"], exclude=workflow.id)
    # Conditional bump: a concurrent save of the same version loses (409).
    updated = db.execute(
        update(Workflow)
        .where(Workflow.id == workflow.id, Workflow.version == workflow.version)
        .values(version=workflow.version + 1, updated_at=utcnow(), **changes)
        .execution_options(synchronize_session=False)
    ).rowcount
    if not updated:
        db.rollback()
        raise WorkflowError(
            409,
            "version_conflict",
            ("L'automatisation a été modifiée ailleurs. Recharge-la avant d'enregistrer."),
        )
    db.commit()
    db.refresh(workflow)
    return workflow


def delete_workflow(db: Session, storage: Storage, workflow: Workflow) -> None:
    """Delete a workflow and its runs (their saved outputs stay in the library); commits."""
    runs = list(db.scalars(select(WorkflowRun).where(WorkflowRun.workflow_id == workflow.id)))
    for run in runs:
        _cancel_job(db, run)
    db.delete(workflow)
    db.commit()
    for run in runs:
        delete_run_files(storage, run.owner_id, run.id)


# --- Runs --------------------------------------------------------------------------


def _check_input_media(db: Session, owner_id: uuid.UUID, media_id: uuid.UUID) -> None:
    media = db.scalar(select(Media).where(Media.id == media_id, Media.owner_id == owner_id))
    if media is None:
        raise WorkflowError(
            404, "media_not_found", "Une image n'existe pas.", media_id=str(media_id)
        )
    if media.status != "ready":
        raise WorkflowError(
            409, "media_not_ready", "Une image n'est pas encore prête.", media_id=str(media_id)
        )
    if media.content_type not in INPUT_FORMATS:
        raise WorkflowError(
            422,
            "unsupported_input",
            "Seules les images JPEG, PNG, WebP et TIFF peuvent être traitées sur le serveur.",
            media_id=str(media_id),
        )


def build_run(
    db: Session,
    workflow: Workflow,
    validation: Validation,
    *,
    trigger: str,
    input_media_id: uuid.UUID | None,
) -> WorkflowRun:
    """Add a queued run, its node states and its job to ``db`` (the caller commits)."""
    run_id = uuid.uuid4()
    job = job_service.enqueue(
        db,
        owner_id=workflow.owner_id,
        type=WORKFLOW_JOB,
        payload={"run_id": str(run_id)},
        resource_id=run_id,
        max_attempts=1,
    )
    run = WorkflowRun(
        id=run_id,
        owner_id=workflow.owner_id,
        workflow_id=workflow.id,
        workflow_name=workflow.name,
        project_id=workflow.project_id,
        graph=workflow.graph,
        trigger=trigger,
        input_media_id=input_media_id,
        status="queued",
        attempt=1,
        job_id=job.id,
    )
    db.add(run)
    rank = {node_id: index for index, node_id in enumerate(validation.order)}
    for node in workflow.graph.get("nodes") or []:
        position = rank.get(node["id"])
        db.add(
            WorkflowRunNode(
                run_id=run_id,
                node_id=node["id"],
                node_type=str(node.get("type"))[:40],
                position=position if position is not None else len(rank),
                status="pending" if position is not None else "skipped",
            )
        )
    add_log(
        db,
        run_id,
        ("Exécution en attente (à l'import d'une image).")
        if trigger == "media_import"
        else ("Exécution en attente."),
    )
    return run


def start_run(
    db: Session,
    settings: Settings,
    workflow: Workflow,
    *,
    input_media_id: uuid.UUID | None,
) -> WorkflowRun:
    """Validate, check the images, store the run and queue its job; commits."""
    validation = validate(workflow, settings)
    if not validation.valid:
        raise WorkflowError(
            422,
            "workflow_invalid",
            "L'automatisation a des erreurs : corrige-les avant de la lancer.",
            issues=[issue.as_dict() for issue in validation.issues if issue.severity == "error"],
        )
    active = db.scalar(
        select(func.count()).where(
            WorkflowRun.owner_id == workflow.owner_id,
            WorkflowRun.status.in_(ACTIVE_RUN_STATUSES),
        )
    )
    if (active or 0) >= MAX_ACTIVE_RUNS_PER_USER:
        raise WorkflowError(
            409,
            "too_many_active_runs",
            (
                f"Au maximum {MAX_ACTIVE_RUNS_PER_USER} exécutions peuvent attendre ou tourner en "
                "même temps."
            ),
        )
    needs_input = False
    for node in workflow.graph.get("nodes") or []:
        if node.get("type") != MEDIA_INPUT_NODE or node["id"] not in validation.order:
            continue
        chosen = (node.get("params") or {}).get("media_id")
        if chosen:
            _check_input_media(db, workflow.owner_id, uuid.UUID(str(chosen)))
        else:
            needs_input = True
    if needs_input and input_media_id is None:
        raise WorkflowError(
            422,
            "run_input_required",
            "Choisis l'image à traiter : une étape « Image de la bibliothèque » n'a pas d'image.",
        )
    if input_media_id is not None:
        _check_input_media(db, workflow.owner_id, input_media_id)
    run = build_run(db, workflow, validation, trigger="manual", input_media_id=input_media_id)
    db.commit()
    return run


def get_owned_run(db: Session, run_id: uuid.UUID, owner_id: uuid.UUID) -> WorkflowRun | None:
    return db.scalar(
        select(WorkflowRun).where(WorkflowRun.id == run_id, WorkflowRun.owner_id == owner_id)
    )


def list_runs(
    db: Session,
    owner_id: uuid.UUID,
    *,
    workflow_id: uuid.UUID | None = None,
    limit: int = 50,
) -> list[WorkflowRun]:
    query = select(WorkflowRun).where(WorkflowRun.owner_id == owner_id)
    if workflow_id is not None:
        query = query.where(WorkflowRun.workflow_id == workflow_id)
    return list(
        db.scalars(
            query.order_by(WorkflowRun.created_at.desc(), WorkflowRun.id.desc()).limit(limit)
        )
    )


def nodes_of(db: Session, run_ids: list[uuid.UUID]) -> dict[uuid.UUID, list[WorkflowRunNode]]:
    result: dict[uuid.UUID, list[WorkflowRunNode]] = {run_id: [] for run_id in run_ids}
    if not run_ids:
        return result
    rows = db.scalars(
        select(WorkflowRunNode)
        .where(WorkflowRunNode.run_id.in_(run_ids))
        .order_by(WorkflowRunNode.position, WorkflowRunNode.node_id)
    )
    for row in rows:
        result[row.run_id].append(row)
    return result


def logs_of(db: Session, run_id: uuid.UUID, limit: int = 500) -> list[WorkflowRunLog]:
    rows = list(
        db.scalars(
            select(WorkflowRunLog)
            .where(WorkflowRunLog.run_id == run_id)
            .order_by(WorkflowRunLog.id.desc())
            .limit(limit)
        )
    )
    rows.reverse()
    return rows


def _cancel_job(db: Session, run: WorkflowRun) -> bool:
    job = db.get(Job, run.job_id) if run.job_id else None
    if job is None:
        return False
    try:
        job_service.cancel(db, job)
    except job_service.JobNotCancellable:
        return False
    return True


def cancel_run(db: Session, run: WorkflowRun) -> WorkflowRun:
    """Cancel a queued or running run; commits."""
    if run.status not in ACTIVE_RUN_STATUSES or not _cancel_job(db, run):
        db.rollback()
        raise WorkflowError(
            409,
            "run_not_cancellable",
            ("Seule une exécution en attente ou en cours peut être annulée."),
        )
    db.commit()
    db.refresh(run)
    return run


def resume_run(db: Session, settings: Settings, run: WorkflowRun) -> WorkflowRun:
    """Queue a failed or cancelled run again, from the nodes that did not succeed; commits."""
    if run.status not in ("failed", "cancelled"):
        raise WorkflowError(
            409, "run_not_resumable", "Seule une exécution échouée ou annulée peut être reprise."
        )
    validation = validate_graph(
        run.graph, engine_available=engine_available(settings), trigger=run.trigger
    )
    if not validation.valid:
        raise WorkflowError(
            422,
            "workflow_invalid",
            "Le graphe de cette exécution n'est plus valide sur ce serveur.",
            issues=[issue.as_dict() for issue in validation.issues if issue.severity == "error"],
        )
    locked = db.scalar(
        select(WorkflowRun)
        .where(WorkflowRun.id == run.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if locked is None or locked.status not in ("failed", "cancelled"):
        db.rollback()
        raise WorkflowError(
            409, "run_not_resumable", "Seule une exécution échouée ou annulée peut être reprise."
        )
    job = job_service.enqueue(
        db,
        owner_id=run.owner_id,
        type=WORKFLOW_JOB,
        payload={"run_id": str(run.id)},
        resource_id=run.id,
        max_attempts=1,
    )
    now = utcnow()
    db.execute(
        update(WorkflowRunNode)
        .where(
            WorkflowRunNode.run_id == run.id,
            WorkflowRunNode.status.in_(("failed", "cancelled", "running", "pending")),
        )
        .values(status="pending", error=None, started_at=None, finished_at=None, updated_at=now)
    )
    locked.status = "queued"
    locked.error = None
    locked.finished_at = None
    locked.attempt = locked.attempt + 1
    locked.job_id = job.id
    add_log(db, run.id, f"Exécution reprise (tentative {locked.attempt}).")
    db.commit()
    db.refresh(locked)
    return locked


def delete_run(db: Session, storage: Storage, run: WorkflowRun) -> None:
    """Delete a finished run and its intermediate files (saved outputs stay); commits."""
    if run.status in ACTIVE_RUN_STATUSES:
        raise WorkflowError(
            409,
            "run_active",
            ("Annule l'exécution avant de la supprimer, ou attends qu'elle se termine."),
        )
    owner_id, run_id = run.owner_id, run.id
    db.delete(run)
    db.commit()
    delete_run_files(storage, owner_id, run_id)
