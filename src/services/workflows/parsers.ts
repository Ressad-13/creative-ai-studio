import {
  NODE_STATUSES,
  RUN_STATUSES,
  WORKFLOW_TRIGGERS,
  type GraphEdge,
  type GraphNode,
  type NodeTypeSpec,
  type ParamSpec,
  type ParamValue,
  type PortSpec,
  type Run,
  type RunLogEntry,
  type RunNode,
  type ValidationIssue,
  type Workflow,
  type WorkflowGraph,
} from "./types";

/**
 * Runtime validation of the /api/v1/workflows payloads. Each parser throws on
 * an unexpected shape; the API client turns that into an `invalid_response`.
 */
type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(what: string): never {
  throw new TypeError(`Réponse invalide : ${what}`);
}

const str = (value: unknown, what: string): string => (typeof value === "string" ? value : invalid(what));
const nonEmpty = (value: unknown, what: string): string => (typeof value === "string" && value !== "" ? value : invalid(what));
const optStr = (value: unknown, what: string): string | null =>
  value === null || value === undefined ? null : typeof value === "string" ? value : invalid(what);
const num = (value: unknown, what: string): number => (typeof value === "number" && Number.isFinite(value) ? value : invalid(what));
const optNum = (value: unknown, what: string): number | null => (value === null || value === undefined ? null : num(value, what));
const bool = (value: unknown, what: string): boolean => (typeof value === "boolean" ? value : invalid(what));
const time = (value: unknown, what: string): string =>
  typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : invalid(what);
const optTime = (value: unknown, what: string): string | null => (value === null || value === undefined ? null : time(value, what));
const list = <T>(value: unknown, parse: (item: unknown) => T, what: string): T[] => (Array.isArray(value) ? value.map(parse) : invalid(what));
const oneOf = <T extends string>(value: unknown, options: readonly T[], what: string): T =>
  (options as readonly unknown[]).includes(value) ? (value as T) : invalid(what);

function paramValue(value: unknown): ParamValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return invalid("parameter value");
}

function port(body: unknown): PortSpec {
  if (!isRecord(body)) invalid("port");
  return {
    name: nonEmpty(body.name, "port"),
    type: oneOf(body.type, ["image", "text"] as const, "port type"),
    label: str(body.label, "port"),
    required: bool(body.required, "port"),
  };
}

function param(body: unknown): ParamSpec {
  if (!isRecord(body)) invalid("parameter");
  return {
    name: nonEmpty(body.name, "parameter"),
    kind: oneOf(body.kind, ["integer", "number", "enum", "text", "boolean", "media"] as const, "parameter kind"),
    label: str(body.label, "parameter"),
    required: bool(body.required, "parameter"),
    default: paramValue(body.default),
    minimum: optNum(body.minimum, "parameter"),
    maximum: optNum(body.maximum, "parameter"),
    options: list(body.options, (item) => str(item, "option"), "parameter"),
    max_length: optNum(body.max_length, "parameter"),
    help: typeof body.help === "string" ? body.help : "",
  };
}

export function parseNodeType(body: unknown): NodeTypeSpec {
  if (!isRecord(body)) invalid("node type");
  return {
    type: nonEmpty(body.type, "node type"),
    label: str(body.label, "node type"),
    category: oneOf(body.category, ["input", "transform", "adjust", "ai", "output"] as const, "node category"),
    description: str(body.description, "node type"),
    inputs: list(body.inputs, port, "node type"),
    outputs: list(body.outputs, port, "node type"),
    params: list(body.params, param, "node type"),
    available: bool(body.available, "node type"),
    unavailable_reason: optStr(body.unavailable_reason, "node type"),
  };
}

/** GET /api/v1/workflows/node-types */
export function parseNodeTypes(body: unknown): NodeTypeSpec[] {
  if (!isRecord(body)) invalid("node types");
  return list(body.node_types, parseNodeType, "node types");
}

function graphNode(body: unknown): GraphNode {
  if (!isRecord(body) || !isRecord(body.position) || !isRecord(body.params)) invalid("graph node");
  const params: Record<string, ParamValue> = {};
  for (const [key, value] of Object.entries(body.params)) params[key] = paramValue(value);
  return {
    id: nonEmpty(body.id, "graph node"),
    type: nonEmpty(body.type, "graph node"),
    position: { x: num(body.position.x, "graph node"), y: num(body.position.y, "graph node") },
    params,
  };
}

function graphEdge(body: unknown): GraphEdge {
  if (!isRecord(body)) invalid("graph edge");
  return {
    id: nonEmpty(body.id, "graph edge"),
    source: nonEmpty(body.source, "graph edge"),
    source_port: nonEmpty(body.source_port, "graph edge"),
    target: nonEmpty(body.target, "graph edge"),
    target_port: nonEmpty(body.target_port, "graph edge"),
  };
}

export function parseGraph(body: unknown): WorkflowGraph {
  if (!isRecord(body)) invalid("graph");
  return { nodes: list(body.nodes, graphNode, "graph"), edges: list(body.edges, graphEdge, "graph") };
}

function issue(body: unknown): ValidationIssue {
  if (!isRecord(body)) invalid("issue");
  return {
    code: str(body.code, "issue"),
    message: str(body.message, "issue"),
    severity: oneOf(body.severity, ["error", "warning"] as const, "issue"),
    node_id: optStr(body.node_id, "issue"),
    edge_id: optStr(body.edge_id, "issue"),
    param: optStr(body.param, "issue"),
  };
}

export function parseWorkflow(body: unknown): Workflow {
  if (!isRecord(body) || !isRecord(body.validation)) invalid("workflow");
  return {
    id: nonEmpty(body.id, "workflow"),
    name: str(body.name, "workflow"),
    description: str(body.description, "workflow"),
    graph: parseGraph(body.graph),
    trigger: oneOf(body.trigger, WORKFLOW_TRIGGERS, "workflow trigger"),
    project_id: optStr(body.project_id, "workflow"),
    version: num(body.version, "workflow"),
    validation: {
      valid: bool(body.validation.valid, "validation"),
      issues: list(body.validation.issues, issue, "validation"),
      order: list(body.validation.order, (item) => str(item, "order"), "validation"),
    },
    created_at: time(body.created_at, "workflow"),
    updated_at: time(body.updated_at, "workflow"),
  };
}

export function parseWorkflowList(body: unknown): Workflow[] {
  if (!isRecord(body)) invalid("workflow list");
  return list(body.items, parseWorkflow, "workflow list");
}

function runNode(body: unknown): RunNode {
  if (!isRecord(body)) invalid("run node");
  const error = body.error;
  return {
    node_id: nonEmpty(body.node_id, "run node"),
    node_type: str(body.node_type, "run node"),
    position: num(body.position, "run node"),
    status: oneOf(body.status, NODE_STATUSES, "run node status"),
    error: isRecord(error) ? { code: str(error.code, "run node"), message: str(error.message, "run node") } : null,
    width: optNum(body.width, "run node"),
    height: optNum(body.height, "run node"),
    format: optStr(body.format, "run node"),
    text_length: optNum(body.text_length, "run node"),
    output_media_id: optStr(body.output_media_id, "run node"),
    started_at: optTime(body.started_at, "run node"),
    finished_at: optTime(body.finished_at, "run node"),
  };
}

function logEntry(body: unknown): RunLogEntry {
  if (!isRecord(body)) invalid("log entry");
  return {
    id: num(body.id, "log entry"),
    created_at: time(body.created_at, "log entry"),
    level: oneOf(body.level, ["info", "error"] as const, "log level"),
    node_id: optStr(body.node_id, "log entry"),
    message: str(body.message, "log entry"),
  };
}

export function parseRun(body: unknown): Run {
  if (!isRecord(body)) invalid("run");
  const error = body.error;
  return {
    id: nonEmpty(body.id, "run"),
    workflow_id: nonEmpty(body.workflow_id, "run"),
    workflow_name: str(body.workflow_name, "run"),
    trigger: oneOf(body.trigger, WORKFLOW_TRIGGERS, "run trigger"),
    status: oneOf(body.status, RUN_STATUSES, "run status"),
    progress: Math.min(100, Math.max(0, Math.round(num(body.progress, "run")))),
    attempt: num(body.attempt, "run"),
    input_media_id: optStr(body.input_media_id, "run"),
    error: isRecord(error)
      ? { code: str(error.code, "run error"), message: str(error.message, "run error"), node_id: optStr(error.node_id, "run error") }
      : null,
    nodes: list(body.nodes, runNode, "run"),
    output_media_ids: list(body.output_media_ids, (item) => nonEmpty(item, "run output"), "run"),
    job_id: optStr(body.job_id, "run"),
    created_at: time(body.created_at, "run"),
    updated_at: time(body.updated_at, "run"),
    started_at: optTime(body.started_at, "run"),
    finished_at: optTime(body.finished_at, "run"),
    logs: body.logs === undefined ? [] : list(body.logs, logEntry, "run"),
  };
}

export function parseRunList(body: unknown): Run[] {
  if (!isRecord(body)) invalid("run list");
  return list(body.items, parseRun, "run list");
}

/** True while the run may still change (worth polling). */
export function isActiveRun(run: Pick<Run, "status">): boolean {
  return run.status === "queued" || run.status === "running";
}

/** A failed or cancelled run can be resumed from the node that did not succeed. */
export function isResumable(run: Pick<Run, "status">): boolean {
  return run.status === "failed" || run.status === "cancelled";
}
