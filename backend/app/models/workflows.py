"""Workflows: graphs of typed image nodes and their runs (Workflow Studio).

* ``Workflow``: a user's graph (nodes, typed ports, edges) saved as JSON, its
  trigger (``manual`` or ``media_import``) and an optimistic-concurrency
  ``version``. A graph may be saved while invalid (a draft); it is validated
  again (app/services/workflows_graph.py) before every run.
* ``WorkflowRun``: one execution. It keeps a snapshot of the graph it runs, so
  editing the workflow never changes a run in progress or its resumption. It is
  executed by a background job of type ``workflow.run`` (``job_id``: its current
  job; resuming a failed run queues a new job and increments ``attempt``).
* ``WorkflowRunNode``: the state of each node of a run (pending, running,
  succeeded, failed, skipped, cancelled), its error and what it produced
  (an intermediate image in storage, or the media created by an output node).
* ``WorkflowRunLog``: the run's journal, in order.
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import JSON, CheckConstraint, ForeignKey, Index, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, Timestamps, UUIDPrimaryKey, utcnow

WORKFLOW_TRIGGERS = ("manual", "media_import")
RUN_STATUSES = ("queued", "running", "succeeded", "failed", "cancelled")
NODE_STATUSES = ("pending", "running", "succeeded", "failed", "skipped", "cancelled")
LOG_LEVELS = ("info", "error")
NAME_MAX_LENGTH = 200
DESCRIPTION_MAX_LENGTH = 2000
LOG_MESSAGE_MAX_LENGTH = 500

# JSON on SQLite, JSONB on PostgreSQL.
JSONValue = JSON().with_variant(JSONB(), "postgresql")


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN (" + ", ".join(f"'{value}'" for value in values) + ")"


class Workflow(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "workflows"
    __table_args__ = (
        CheckConstraint(_in("trigger", WORKFLOW_TRIGGERS), name="trigger"),
        CheckConstraint("version >= 1", name="version_positive"),
        Index("ix_workflows_owner_id_updated_at", "owner_id", "updated_at"),
    )

    # Indexed by ix_workflows_owner_id_updated_at (listing order).
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    # Outputs of the runs are attached to this project when it still exists.
    project_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("projects.id", ondelete="SET NULL"), default=None, index=True
    )
    name: Mapped[str] = mapped_column(String(NAME_MAX_LENGTH))
    description: Mapped[str] = mapped_column(String(DESCRIPTION_MAX_LENGTH), default="")
    # {"nodes": [...], "edges": [...]} (app/schemas/workflows.py WorkflowGraph).
    graph: Mapped[dict[str, Any]] = mapped_column(JSONValue)
    trigger: Mapped[str] = mapped_column(String(20), default="manual")
    version: Mapped[int] = mapped_column(default=1)


class WorkflowRun(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "workflow_runs"
    __table_args__ = (
        CheckConstraint(_in("status", RUN_STATUSES), name="status"),
        CheckConstraint(_in("trigger", WORKFLOW_TRIGGERS), name="trigger"),
        CheckConstraint("attempt >= 1", name="attempt_positive"),
        Index("ix_workflow_runs_owner_id_created_at", "owner_id", "created_at"),
        Index("ix_workflow_runs_workflow_id_created_at", "workflow_id", "created_at"),
    )

    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    workflow_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workflows.id", ondelete="CASCADE"))
    workflow_name: Mapped[str] = mapped_column(String(NAME_MAX_LENGTH))
    project_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("projects.id", ondelete="SET NULL"), default=None
    )
    # Snapshot of the workflow's graph when the run was created.
    graph: Mapped[dict[str, Any]] = mapped_column(JSONValue)
    trigger: Mapped[str] = mapped_column(String(20), default="manual")
    # The image given to the run (manual run or imported media) for the media
    # input nodes without a media of their own.
    input_media_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("media.id", ondelete="SET NULL"), default=None
    )
    status: Mapped[str] = mapped_column(String(20), default="queued")
    attempt: Mapped[int] = mapped_column(default=1)
    job_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("jobs.id", ondelete="SET NULL"), default=None, index=True
    )
    error: Mapped[dict[str, Any] | None] = mapped_column(JSONValue, default=None)
    started_at: Mapped[datetime | None] = mapped_column(default=None)
    finished_at: Mapped[datetime | None] = mapped_column(default=None)


class WorkflowRunNode(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "workflow_run_nodes"
    __table_args__ = (
        CheckConstraint(_in("status", NODE_STATUSES), name="status"),
        UniqueConstraint("run_id", "node_id", name="uq_workflow_run_nodes_run_id_node_id"),
    )

    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workflow_runs.id", ondelete="CASCADE"))
    node_id: Mapped[str] = mapped_column(String(40))
    node_type: Mapped[str] = mapped_column(String(40))
    # Execution order of the node in the run (topological order), from 0.
    position: Mapped[int] = mapped_column(default=0)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    error: Mapped[dict[str, Any] | None] = mapped_column(JSONValue, default=None)
    # What the node produced: {"kind": "image", "key", "format", "width", "height"}
    # or {"kind": "text", "text"}; None before it succeeded.
    output: Mapped[dict[str, Any] | None] = mapped_column(JSONValue, default=None)
    # The media created by an output node (kept when the run is deleted).
    output_media_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("media.id", ondelete="SET NULL"), default=None, index=True
    )
    started_at: Mapped[datetime | None] = mapped_column(default=None)
    finished_at: Mapped[datetime | None] = mapped_column(default=None)


class WorkflowRunLog(Base):
    __tablename__ = "workflow_run_logs"
    __table_args__ = (
        CheckConstraint(_in("level", LOG_LEVELS), name="level"),
        Index("ix_workflow_run_logs_run_id_id", "run_id", "id"),
    )

    # Increasing: the journal's order.
    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workflow_runs.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(default=utcnow)
    level: Mapped[str] = mapped_column(String(10), default="info")
    node_id: Mapped[str | None] = mapped_column(String(40), default=None)
    message: Mapped[str] = mapped_column(String(LOG_MESSAGE_MAX_LENGTH))


# The job handler (``workflow.run``) and the media-import automation register
# themselves on import. Importing them here makes every process that loads the
# models (the API, and the worker through jobs.load_handlers -> load_all_models)
# know them, without editing the shared HANDLER_MODULES of app/services/jobs.py
# (backend-media track). The coordinator may move them there at integration.
from app.services import workflows_automation as _automation  # noqa: E402, F401
from app.services import workflows_engine as _engine  # noqa: E402, F401
