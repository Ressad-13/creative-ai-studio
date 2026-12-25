"""Workflow Studio API (/api/v1/workflows): workflows, node types, runs.

A workflow is a graph of typed image nodes executed for real by the job queue
(app/services/workflows_engine.py). Graphs may be saved while invalid (drafts):
every workflow comes with its validation report, and a run is refused with 422
workflow_invalid while the graph has an error. Runs report each node's status
and a journal; a failed or cancelled run can be resumed from the node that did
not succeed. The AI generation node is only available when a generation engine is
configured on the server (GET /node-types says so); nothing is simulated.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Body, Query, Response, status
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, DbSession, SettingsDep, rate_limit
from app.core.config import Settings
from app.core.errors import ApiError
from app.models.workflows import Workflow as WorkflowRecord
from app.models.workflows import WorkflowRun, WorkflowRunNode
from app.schemas.errors import error_responses
from app.schemas.workflows import (
    NodeTypeCatalog,
    Run,
    RunCreate,
    RunDetail,
    RunList,
    Workflow,
    WorkflowCreate,
    WorkflowList,
    WorkflowUpdate,
)
from app.services import workflows as workflow_service
from app.services.storage import get_storage
from app.services.workflows_engine import engine_available
from app.services.workflows_graph import catalog

router = APIRouter(prefix="/api/v1/workflows", tags=["workflows"])

RATE_WINDOW_SECONDS = 60
READ_LIMIT = 600
WRITE_LIMIT = 120
RUN_LIMIT = 30


def _per_user(name: str, limit: int):
    # One bucket per endpoint (tests/test_security_rate_limits.py).
    return Annotated[
        None,
        rate_limit(
            f"workflows_{name}", limit=limit, window_seconds=RATE_WINDOW_SECONDS, per="user"
        ),
    ]


def _raise(error: workflow_service.WorkflowError) -> None:
    raise ApiError(error.status_code, error.code, error.message, **error.extra) from error


def _owned(db: Session, workflow_id: uuid.UUID, user_id: uuid.UUID) -> WorkflowRecord:
    workflow = workflow_service.get_owned(db, workflow_id, user_id)
    if workflow is None:
        raise ApiError(404, "not_found", "Automatisation introuvable.")
    return workflow


def _owned_run(db: Session, run_id: uuid.UUID, user_id: uuid.UUID) -> WorkflowRun:
    run = workflow_service.get_owned_run(db, run_id, user_id)
    if run is None:
        raise ApiError(404, "not_found", "Exécution introuvable.")
    return run


def _workflow_out(workflow: WorkflowRecord, settings: Settings) -> Workflow:
    validation = workflow_service.validate(workflow, settings)
    graph = workflow.graph or {}
    return Workflow.model_validate(
        {
            "id": workflow.id,
            "name": workflow.name,
            "description": workflow.description,
            "graph": {
                "nodes": [
                    {
                        "id": node["id"],
                        "type": node["type"],
                        "position": node.get("position") or {"x": 0, "y": 0},
                        "params": node.get("params") or {},
                    }
                    for node in graph.get("nodes") or []
                ],
                "edges": graph.get("edges") or [],
            },
            "trigger": workflow.trigger,
            "project_id": workflow.project_id,
            "version": workflow.version,
            "validation": {
                "valid": validation.valid,
                "issues": [issue.as_dict() for issue in validation.issues],
                "order": validation.order,
            },
            "created_at": workflow.created_at,
            "updated_at": workflow.updated_at,
        }
    )


def _node_out(row: WorkflowRunNode) -> dict:
    output = row.output if isinstance(row.output, dict) else {}
    error = row.error if isinstance(row.error, dict) else None
    return {
        "node_id": row.node_id,
        "node_type": row.node_type,
        "position": row.position,
        "status": row.status,
        "error": (
            {"code": str(error.get("code", "")), "message": str(error.get("message", ""))}
            if error
            else None
        ),
        "width": output.get("width"),
        "height": output.get("height"),
        "format": output.get("format"),
        "text_length": len(output["text"]) if output.get("kind") == "text" else None,
        "output_media_id": row.output_media_id,
        "started_at": row.started_at,
        "finished_at": row.finished_at,
    }


def _run_out(run: WorkflowRun, nodes: list[WorkflowRunNode]) -> dict:
    executed = [n for n in nodes if n.status != "skipped"]
    done = sum(1 for n in executed if n.status == "succeeded")
    error = run.error if isinstance(run.error, dict) else None
    return {
        "id": run.id,
        "workflow_id": run.workflow_id,
        "workflow_name": run.workflow_name,
        "trigger": run.trigger,
        "status": run.status,
        "progress": round(done * 100 / len(executed)) if executed else 0,
        "attempt": run.attempt,
        "input_media_id": run.input_media_id,
        "error": (
            {
                "code": str(error.get("code", "")),
                "message": str(error.get("message", "")),
                "node_id": error.get("node_id"),
            }
            if error
            else None
        ),
        "nodes": [_node_out(n) for n in nodes],
        "output_media_ids": [n.output_media_id for n in nodes if n.output_media_id is not None],
        "job_id": run.job_id,
        "created_at": run.created_at,
        "updated_at": run.updated_at,
        "started_at": run.started_at,
        "finished_at": run.finished_at,
    }


def _runs_out(db: Session, runs: list[WorkflowRun]) -> list[Run]:
    nodes = workflow_service.nodes_of(db, [run.id for run in runs])
    return [Run.model_validate(_run_out(run, nodes[run.id])) for run in runs]


def _detail(db: Session, run: WorkflowRun) -> RunDetail:
    db.refresh(run)
    nodes = workflow_service.nodes_of(db, [run.id])[run.id]
    logs = workflow_service.logs_of(db, run.id)
    return RunDetail.model_validate(
        {
            **_run_out(run, nodes),
            "logs": [
                {
                    "id": log.id,
                    "created_at": log.created_at,
                    "level": log.level,
                    "node_id": log.node_id,
                    "message": log.message,
                }
                for log in logs
            ],
        }
    )


# --- Node types and runs (static paths first) ----------------------------------------


@router.get(
    "/node-types",
    response_model=NodeTypeCatalog,
    responses=error_responses(401, 429),
    summary="The node types a workflow can use, with their ports and parameters",
    description=(
        "available is false for the AI generation node while no generation engine is "
        "configured on this server (the default): a graph using it cannot run."
    ),
)
def list_node_types(
    user: CurrentUser, settings: SettingsDep, _limit: _per_user("list_node_types", READ_LIMIT)
) -> NodeTypeCatalog:
    return NodeTypeCatalog.model_validate({"node_types": catalog(engine_available(settings))})


@router.get(
    "/runs",
    response_model=RunList,
    responses=error_responses(401, 422, 429),
    summary="My recent runs, newest first (all workflows)",
)
def list_all_runs(
    db: DbSession,
    user: CurrentUser,
    _limit: _per_user("list_all_runs", READ_LIMIT),
    limit: Annotated[int, Query(ge=1, le=workflow_service.RUNS_PAGE_LIMIT)] = 50,
) -> RunList:
    return RunList(items=_runs_out(db, workflow_service.list_runs(db, user.id, limit=limit)))


@router.get(
    "/runs/{run_id}",
    response_model=RunDetail,
    responses=error_responses(401, 404, 429),
    summary="A run: status, state of each node, journal",
)
def get_run(
    run_id: uuid.UUID, db: DbSession, user: CurrentUser, _limit: _per_user("get_run", READ_LIMIT)
) -> RunDetail:
    return _detail(db, _owned_run(db, run_id, user.id))


@router.post(
    "/runs/{run_id}/cancel",
    response_model=RunDetail,
    responses=error_responses(401, 404, 409, 429),
    summary="Cancel a queued or running run",
    description=(
        "A queued run is cancelled at once; a running one stops before its next node "
        "(or at the engine's next checkpoint). Images already saved stay in the library. "
        "A finished run answers 409 run_not_cancellable."
    ),
)
def cancel_run(
    run_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
    _limit: _per_user("cancel_run", WRITE_LIMIT),
) -> RunDetail:
    run = _owned_run(db, run_id, user.id)
    try:
        workflow_service.cancel_run(db, run)
    except workflow_service.WorkflowError as error:
        _raise(error)
    return _detail(db, run)


@router.post(
    "/runs/{run_id}/resume",
    response_model=RunDetail,
    responses=error_responses(401, 404, 409, 422, 429),
    summary="Resume a failed or cancelled run from the node that did not succeed",
    description=(
        "Nodes that succeeded keep their result (images already saved are not saved "
        "again); the others run again in a new job (attempt + 1). The run's own graph "
        "snapshot is used, not later edits of the workflow."
    ),
)
def resume_run(
    run_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: _per_user("resume_run", RUN_LIMIT),
) -> RunDetail:
    run = _owned_run(db, run_id, user.id)
    try:
        run = workflow_service.resume_run(db, settings, run)
    except workflow_service.WorkflowError as error:
        _raise(error)
    return _detail(db, run)


@router.delete(
    "/runs/{run_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(401, 404, 409, 429),
    summary="Delete a finished run (its saved images stay in the library)",
)
def delete_run(
    run_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: _per_user("delete_run", WRITE_LIMIT),
) -> Response:
    run = _owned_run(db, run_id, user.id)
    try:
        workflow_service.delete_run(db, get_storage(settings), run)
    except workflow_service.WorkflowError as error:
        _raise(error)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Workflows -----------------------------------------------------------------------


@router.get(
    "",
    response_model=WorkflowList,
    responses=error_responses(401, 429),
    summary="My workflows, most recently changed first",
)
def list_workflows(
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: _per_user("list_workflows", READ_LIMIT),
) -> WorkflowList:
    return WorkflowList(
        items=[_workflow_out(w, settings) for w in workflow_service.list_workflows(db, user.id)]
    )


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=Workflow,
    responses=error_responses(401, 404, 409, 422, 429),
    summary="Create a workflow (saved even if its graph is not valid yet)",
)
def create_workflow(
    body: Annotated[WorkflowCreate, Body()],
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: _per_user("create_workflow", WRITE_LIMIT),
) -> Workflow:
    try:
        workflow = workflow_service.create_workflow(
            db,
            owner_id=user.id,
            name=body.name,
            description=body.description,
            graph=body.graph.model_dump(mode="json"),
            trigger=body.trigger,
            project_id=body.project_id,
        )
    except workflow_service.WorkflowError as error:
        _raise(error)
    return _workflow_out(workflow, settings)


@router.get(
    "/{workflow_id}",
    response_model=Workflow,
    responses=error_responses(401, 404, 429),
    summary="A workflow with its validation report",
)
def get_workflow(
    workflow_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: _per_user("get_workflow", READ_LIMIT),
) -> Workflow:
    return _workflow_out(_owned(db, workflow_id, user.id), settings)


@router.patch(
    "/{workflow_id}",
    response_model=Workflow,
    responses=error_responses(401, 404, 409, 422, 429),
    summary="Change a workflow (only the given fields)",
    description=(
        "Give the version you read: if the workflow changed meanwhile, the answer is 409 "
        "version_conflict and nothing changes. Runs already created keep their graph."
    ),
)
def update_workflow(
    workflow_id: uuid.UUID,
    body: Annotated[WorkflowUpdate, Body()],
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: _per_user("update_workflow", WRITE_LIMIT),
) -> Workflow:
    workflow = _owned(db, workflow_id, user.id)
    changes: dict = {}
    for name in ("name", "description", "trigger"):
        value = getattr(body, name)
        if value is not None:
            changes[name] = value
    if body.graph is not None:
        changes["graph"] = body.graph.model_dump(mode="json")
    if "project_id" in body.model_fields_set:
        changes["project_id"] = body.project_id
    try:
        workflow = workflow_service.update_workflow(
            db, workflow, expected_version=body.version, changes=changes
        )
    except workflow_service.WorkflowError as error:
        _raise(error)
    return _workflow_out(workflow, settings)


@router.delete(
    "/{workflow_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=error_responses(401, 404, 429),
    summary="Delete a workflow and its runs (saved images stay in the library)",
)
def delete_workflow(
    workflow_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: _per_user("delete_workflow", WRITE_LIMIT),
) -> Response:
    workflow = _owned(db, workflow_id, user.id)
    workflow_service.delete_workflow(db, get_storage(settings), workflow)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{workflow_id}/runs",
    status_code=status.HTTP_201_CREATED,
    response_model=RunDetail,
    responses=error_responses(401, 404, 409, 422, 429),
    summary="Run a workflow",
    description=(
        "Refused with 422 workflow_invalid (details in issues) while the graph has an "
        "error, and 422 run_input_required when an “Image from library” node has no image "
        "and no input_media_id is given. Images must be the caller's own ready JPEG, PNG, "
        "WebP or TIFF media (404 media_not_found, 409 media_not_ready, 422 "
        "unsupported_input). The run is executed by the job queue: poll GET "
        "/runs/{run_id}."
    ),
)
def start_run(
    workflow_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
    settings: SettingsDep,
    _limit: _per_user("start_run", RUN_LIMIT),
    body: Annotated[RunCreate | None, Body()] = None,
) -> RunDetail:
    workflow = _owned(db, workflow_id, user.id)
    try:
        run = workflow_service.start_run(
            db, settings, workflow, input_media_id=body.input_media_id if body else None
        )
    except workflow_service.WorkflowError as error:
        _raise(error)
    return _detail(db, run)


@router.get(
    "/{workflow_id}/runs",
    response_model=RunList,
    responses=error_responses(401, 404, 422, 429),
    summary="Runs of a workflow, newest first",
)
def list_workflow_runs(
    workflow_id: uuid.UUID,
    db: DbSession,
    user: CurrentUser,
    _limit: _per_user("list_workflow_runs", READ_LIMIT),
    limit: Annotated[int, Query(ge=1, le=workflow_service.RUNS_PAGE_LIMIT)] = 50,
) -> RunList:
    workflow = _owned(db, workflow_id, user.id)
    runs = workflow_service.list_runs(db, user.id, workflow_id=workflow.id, limit=limit)
    return RunList(items=_runs_out(db, runs))
