/**
 * Workflow Studio types, mirroring backend/app/schemas/workflows.py
 * (/api/v1/workflows). The node catalog (ports, parameters, availability)
 * comes from the server (GET /node-types): the client never invents node types.
 */
export type PortType = "image" | "text";
export type ParamKind = "integer" | "number" | "enum" | "text" | "boolean" | "media";
export type NodeCategory = "input" | "transform" | "adjust" | "ai" | "output";
export type WorkflowTrigger = "manual" | "media_import";
export type RunStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type NodeStatus = "pending" | "running" | "succeeded" | "failed" | "skipped" | "cancelled";
export type ParamValue = string | number | boolean | null;

export const RUN_STATUSES: readonly RunStatus[] = ["queued", "running", "succeeded", "failed", "cancelled"];
export const NODE_STATUSES: readonly NodeStatus[] = ["pending", "running", "succeeded", "failed", "skipped", "cancelled"];
export const WORKFLOW_TRIGGERS: readonly WorkflowTrigger[] = ["manual", "media_import"];

export interface PortSpec {
  name: string;
  type: PortType;
  label: string;
  required: boolean;
}

export interface ParamSpec {
  name: string;
  kind: ParamKind;
  label: string;
  required: boolean;
  default: ParamValue;
  minimum: number | null;
  maximum: number | null;
  options: string[];
  max_length: number | null;
  help: string;
}

export interface NodeTypeSpec {
  type: string;
  label: string;
  category: NodeCategory;
  description: string;
  inputs: PortSpec[];
  outputs: PortSpec[];
  params: ParamSpec[];
  available: boolean;
  unavailable_reason: string | null;
}

export interface GraphNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  params: Record<string, ParamValue>;
}

export interface GraphEdge {
  id: string;
  source: string;
  source_port: string;
  target: string;
  target_port: string;
}

export interface WorkflowGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface ValidationIssue {
  code: string;
  message: string;
  severity: "error" | "warning";
  node_id: string | null;
  edge_id: string | null;
  param: string | null;
}

export interface WorkflowValidation {
  valid: boolean;
  issues: ValidationIssue[];
  order: string[];
}

export interface Workflow {
  id: string;
  name: string;
  description: string;
  graph: WorkflowGraph;
  trigger: WorkflowTrigger;
  project_id: string | null;
  version: number;
  validation: WorkflowValidation;
  created_at: string;
  updated_at: string;
}

export interface WorkflowSave {
  name: string;
  description: string;
  graph: WorkflowGraph;
  trigger: WorkflowTrigger;
}

export interface RunNode {
  node_id: string;
  node_type: string;
  position: number;
  status: NodeStatus;
  error: { code: string; message: string } | null;
  width: number | null;
  height: number | null;
  format: string | null;
  text_length: number | null;
  output_media_id: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface RunLogEntry {
  id: number;
  created_at: string;
  level: "info" | "error";
  node_id: string | null;
  message: string;
}

export interface Run {
  id: string;
  workflow_id: string;
  workflow_name: string;
  trigger: WorkflowTrigger;
  status: RunStatus;
  progress: number;
  attempt: number;
  input_media_id: string | null;
  error: { code: string; message: string; node_id: string | null } | null;
  nodes: RunNode[];
  output_media_ids: string[];
  job_id: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  /** Only in the detail of one run (GET /runs/{id}); empty in lists. */
  logs: RunLogEntry[];
}
