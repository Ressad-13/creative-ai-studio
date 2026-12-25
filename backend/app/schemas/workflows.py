"""Workflow Studio request and response models (/api/v1/workflows)."""

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import Field, StringConstraints, field_validator

from app.models.workflows import DESCRIPTION_MAX_LENGTH, NAME_MAX_LENGTH
from app.schemas.base import RequestModel, ResponseModel
from app.services.workflows_graph import MAX_EDGES, MAX_NODES, NODE_ID

WorkflowTrigger = Literal["manual", "media_import"]
RunStatus = Literal["queued", "running", "succeeded", "failed", "cancelled"]
NodeStatus = Literal["pending", "running", "succeeded", "failed", "skipped", "cancelled"]
PortType = Literal["image", "text"]
ParamKind = Literal["integer", "number", "enum", "text", "boolean", "media"]
NodeCategory = Literal["input", "transform", "adjust", "ai", "output"]

MAX_PARAMS = 20
PARAM_TEXT_MAX_LENGTH = 1000
COORDINATE_LIMIT = 100_000

GraphId = Annotated[
    str,
    StringConstraints(pattern=NODE_ID.pattern),
    Field(description="1 to 40 characters: lowercase letters, digits, - and _."),
]
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=NAME_MAX_LENGTH)
]
Description = Annotated[str, StringConstraints(max_length=DESCRIPTION_MAX_LENGTH)]
ParamValue = (
    bool | int | float | Annotated[str, StringConstraints(max_length=PARAM_TEXT_MAX_LENGTH)] | None
)


class NodePosition(RequestModel):
    x: float = Field(ge=-COORDINATE_LIMIT, le=COORDINATE_LIMIT)
    y: float = Field(ge=-COORDINATE_LIMIT, le=COORDINATE_LIMIT)


class WorkflowNode(RequestModel):
    id: GraphId
    type: Annotated[str, StringConstraints(min_length=1, max_length=40)]
    position: NodePosition = Field(default_factory=lambda: NodePosition(x=0, y=0))
    params: dict[Annotated[str, StringConstraints(max_length=40)], ParamValue] = Field(
        default_factory=dict,
        description="Values of the node type's parameters (GET /node-types).",
    )

    @field_validator("params")
    @classmethod
    def _few_params(cls, value: dict[str, Any]) -> dict[str, Any]:
        if len(value) > MAX_PARAMS:
            raise ValueError(f"Au maximum {MAX_PARAMS} paramètres.")
        return value


class WorkflowEdge(RequestModel):
    id: GraphId
    source: GraphId
    source_port: Annotated[str, StringConstraints(min_length=1, max_length=40)]
    target: GraphId
    target_port: Annotated[str, StringConstraints(min_length=1, max_length=40)]


class WorkflowGraph(RequestModel):
    """Nodes and connections. Saved even when invalid; see ``validation``."""

    nodes: list[WorkflowNode] = Field(default_factory=list, max_length=MAX_NODES)
    edges: list[WorkflowEdge] = Field(default_factory=list, max_length=MAX_EDGES)


class WorkflowCreate(RequestModel):
    name: Name
    description: Description = ""
    graph: WorkflowGraph = Field(default_factory=WorkflowGraph)
    trigger: WorkflowTrigger = "manual"
    project_id: uuid.UUID | None = None


class WorkflowUpdate(RequestModel):
    """Only the given fields change. ``version``: the version read (409 if it changed)."""

    version: int | None = Field(default=None, ge=1)
    name: Name | None = None
    description: Description | None = None
    graph: WorkflowGraph | None = None
    trigger: WorkflowTrigger | None = None
    project_id: uuid.UUID | None = None


class RunCreate(RequestModel):
    input_media_id: uuid.UUID | None = Field(
        default=None,
        description="Image for the “Image from library” nodes that have none of their own.",
    )


class ValidationIssue(ResponseModel):
    code: str
    message: str
    severity: Literal["error", "warning"]
    node_id: str | None = None
    edge_id: str | None = None
    param: str | None = None


class WorkflowValidation(ResponseModel):
    valid: bool
    issues: list[ValidationIssue]
    order: list[str] = Field(description="Execution order of the nodes leading to an output.")


class GraphNodeOut(ResponseModel):
    id: str
    type: str
    position: dict[str, float]
    params: dict[str, Any]


class GraphEdgeOut(ResponseModel):
    id: str
    source: str
    source_port: str
    target: str
    target_port: str


class GraphOut(ResponseModel):
    nodes: list[GraphNodeOut]
    edges: list[GraphEdgeOut]


class Workflow(ResponseModel):
    id: uuid.UUID
    name: str
    description: str
    graph: GraphOut
    trigger: WorkflowTrigger
    project_id: uuid.UUID | None
    version: int
    validation: WorkflowValidation
    created_at: datetime
    updated_at: datetime


class WorkflowList(ResponseModel):
    items: list[Workflow]


class PortSpec(ResponseModel):
    name: str
    type: PortType
    label: str
    required: bool


class ParamSpec(ResponseModel):
    name: str
    kind: ParamKind
    label: str
    required: bool
    default: Any = None
    minimum: float | None = None
    maximum: float | None = None
    options: list[str]
    max_length: int | None = None
    help: str


class NodeTypeSpec(ResponseModel):
    type: str
    label: str
    category: NodeCategory
    description: str
    inputs: list[PortSpec]
    outputs: list[PortSpec]
    params: list[ParamSpec]
    available: bool
    unavailable_reason: str | None = None


class NodeTypeCatalog(ResponseModel):
    node_types: list[NodeTypeSpec]


class RunError(ResponseModel):
    code: str
    message: str
    node_id: str | None = None


class NodeError(ResponseModel):
    code: str
    message: str


class RunNode(ResponseModel):
    node_id: str
    node_type: str
    position: int
    status: NodeStatus
    error: NodeError | None = None
    width: int | None = None
    height: int | None = None
    format: str | None = None
    text_length: int | None = None
    output_media_id: uuid.UUID | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None


class RunLogEntry(ResponseModel):
    id: int
    created_at: datetime
    level: Literal["info", "error"]
    node_id: str | None = None
    message: str


class Run(ResponseModel):
    id: uuid.UUID
    workflow_id: uuid.UUID
    workflow_name: str
    trigger: WorkflowTrigger
    status: RunStatus
    progress: int = Field(description="Share of the executed nodes that finished, 0-100.")
    attempt: int
    input_media_id: uuid.UUID | None
    error: RunError | None = None
    nodes: list[RunNode]
    output_media_ids: list[uuid.UUID]
    job_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime
    started_at: datetime | None = None
    finished_at: datetime | None = None


class RunDetail(Run):
    logs: list[RunLogEntry]


class RunList(ResponseModel):
    items: list[Run]
