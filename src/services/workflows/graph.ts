import type { GraphEdge, GraphNode, NodeTypeSpec, ParamSpec, ParamValue, ValidationIssue, WorkflowGraph, WorkflowTrigger } from "./types";

/**
 * Pure editing and validation of workflow graphs, with the node catalog given
 * by the server (GET /node-types). The rules mirror
 * backend/app/services/workflows_graph.py so the editor shows problems while
 * the user edits; the server's report stays the authority (it is returned with
 * every saved workflow, and a run is refused while the graph has an error).
 */
export const MAX_NODES = 50;
export const MAX_EDGES = 100;
export const NODE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const OUTPUT_NODE = "output";
export const MEDIA_INPUT_NODE = "media_input";
export const NODE_WIDTH = 208;
export const NODE_HEIGHT = 96;

export type Catalog = ReadonlyMap<string, NodeTypeSpec>;

export function catalogOf(types: readonly NodeTypeSpec[]): Catalog {
  return new Map(types.map((type) => [type.type, type]));
}

export const emptyGraph = (): WorkflowGraph => ({ nodes: [], edges: [] });

function nextId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let index = 1; ; index += 1) {
    const candidate = `${prefix}${index}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** Where a new node goes: right of the last node, wrapping to a new row past `maxX`. */
export function nextPosition(graph: WorkflowGraph, maxX = 560): { x: number; y: number } {
  if (graph.nodes.length === 0) return { x: 24, y: 24 };
  const last = graph.nodes[graph.nodes.length - 1];
  const x = last.position.x + NODE_WIDTH + 48;
  if (x <= maxX) return { x, y: last.position.y };
  const bottom = Math.max(...graph.nodes.map((node) => node.position.y));
  return { x: 24, y: bottom + 200 };
}

export function addNode(graph: WorkflowGraph, type: NodeTypeSpec, position = nextPosition(graph)): { graph: WorkflowGraph; node: GraphNode } {
  const node: GraphNode = {
    id: nextId("n", graph.nodes.map((n) => n.id)),
    type: type.type,
    position: { x: Math.round(position.x), y: Math.round(position.y) },
    params: {},
  };
  return { graph: { ...graph, nodes: [...graph.nodes, node] }, node };
}

export function removeNode(graph: WorkflowGraph, nodeId: string): WorkflowGraph {
  return {
    nodes: graph.nodes.filter((node) => node.id !== nodeId),
    edges: graph.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
  };
}

export function moveNode(graph: WorkflowGraph, nodeId: string, position: { x: number; y: number }): WorkflowGraph {
  const clamp = (value: number) => Math.round(Math.min(100_000, Math.max(0, value)));
  return {
    ...graph,
    nodes: graph.nodes.map((node) => (node.id === nodeId ? { ...node, position: { x: clamp(position.x), y: clamp(position.y) } } : node)),
  };
}

/** Sets a parameter; an empty value removes it (the default applies). */
export function setParam(graph: WorkflowGraph, nodeId: string, name: string, value: ParamValue): WorkflowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      if (node.id !== nodeId) return node;
      const params = { ...node.params };
      if (value === null || value === "") delete params[name];
      else params[name] = value;
      return { ...node, params };
    }),
  };
}

/** True if a path leads from `from` to `to`. */
export function reaches(graph: WorkflowGraph, from: string, to: string): boolean {
  const stack = [from];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const current = stack.pop() as string;
    if (current === to) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const edge of graph.edges) if (edge.source === current) stack.push(edge.target);
  }
  return false;
}

export type ConnectResult = { ok: true; graph: WorkflowGraph; edge: GraphEdge } | { ok: false; reason: string };

/**
 * Connects an output port to an input port. The ports must exist and have the
 * same type, and the connection must not create a cycle. An input accepts one
 * connection: an existing one is replaced.
 */
export function connect(
  graph: WorkflowGraph,
  catalog: Catalog,
  source: string,
  sourcePort: string,
  target: string,
  targetPort: string,
): ConnectResult {
  const sourceNode = graph.nodes.find((node) => node.id === source);
  const targetNode = graph.nodes.find((node) => node.id === target);
  if (!sourceNode || !targetNode) return { ok: false, reason: "Cette étape n'existe plus." };
  if (source === target) return { ok: false, reason: "Une étape ne peut pas être reliée à elle-même." };
  const out = catalog.get(sourceNode.type)?.outputs.find((port) => port.name === sourcePort);
  const input = catalog.get(targetNode.type)?.inputs.find((port) => port.name === targetPort);
  if (!out || !input) return { ok: false, reason: "Ce point de connexion n'existe pas." };
  if (out.type !== input.type) return { ok: false, reason: `Une sortie ${out.type} ne peut pas être reliée à une entrée ${input.type}.` };
  if (reaches(graph, target, source)) return { ok: false, reason: "Ce lien créerait une boucle." };
  const kept = graph.edges.filter((edge) => !(edge.target === target && edge.target_port === targetPort));
  if (kept.length >= MAX_EDGES) return { ok: false, reason: `Une automatisation a au maximum ${MAX_EDGES} liens.` };
  const edge: GraphEdge = {
    id: nextId("e", graph.edges.map((e) => e.id)),
    source,
    source_port: sourcePort,
    target,
    target_port: targetPort,
  };
  return { ok: true, graph: { ...graph, edges: [...kept, edge] }, edge };
}

export function disconnect(graph: WorkflowGraph, target: string, targetPort: string): WorkflowGraph {
  return { ...graph, edges: graph.edges.filter((edge) => !(edge.target === target && edge.target_port === targetPort)) };
}

/** The connection reaching an input port, if any. */
export function incoming(graph: WorkflowGraph, target: string, targetPort: string): GraphEdge | undefined {
  return graph.edges.find((edge) => edge.target === target && edge.target_port === targetPort);
}

/** Output ports of other nodes that could feed this input without a type mismatch or a loop. */
export function candidateSources(graph: WorkflowGraph, catalog: Catalog, target: string, targetPort: string) {
  const targetNode = graph.nodes.find((node) => node.id === target);
  const input = targetNode && catalog.get(targetNode.type)?.inputs.find((port) => port.name === targetPort);
  if (!input) return [];
  return graph.nodes.flatMap((node) =>
    node.id === target || reaches(graph, target, node.id)
      ? []
      : (catalog.get(node.type)?.outputs ?? []).filter((port) => port.type === input.type).map((port) => ({ node, port })),
  );
}

const isBlank = (value: ParamValue | undefined) => value === null || value === undefined || (typeof value === "string" && value.trim() === "");

export function paramProblem(param: ParamSpec, value: ParamValue | undefined): string | null {
  if (isBlank(value)) return null;
  switch (param.kind) {
    case "boolean":
      return typeof value === "boolean" ? null : "doit être vrai ou faux";
    case "integer":
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return "doit être un nombre";
      if (param.kind === "integer" && !Number.isInteger(value)) return "doit être un nombre entier";
      if (param.minimum !== null && value < param.minimum) return `doit valoir au moins ${param.minimum}`;
      if (param.maximum !== null && value > param.maximum) return `doit valoir au plus ${param.maximum}`;
      return null;
    }
    case "enum":
      return param.options.includes(String(value)) ? null : `doit être l'une des valeurs ${param.options.join(", ")}`;
    case "media":
      return typeof value === "string" && /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(value) ? null : "doit être un identifiant de média";
    default:
      if (typeof value !== "string") return "doit être un texte";
      if (param.max_length !== null && value.length > param.max_length) return `doit faire au plus ${param.max_length} caractères`;
      return null;
  }
}

/** Kahn's topological order of the nodes; ties keep the node list order. Null with a cycle. */
export function topologicalOrder(graph: WorkflowGraph): string[] | null {
  const ids = graph.nodes.map((node) => node.id);
  const indegree = new Map(ids.map((nodeId) => [nodeId, 0]));
  for (const edge of graph.edges) if (indegree.has(edge.target) && indegree.has(edge.source)) indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
  const ready = ids.filter((nodeId) => indegree.get(nodeId) === 0);
  const order: string[] = [];
  while (ready.length > 0) {
    const current = ready.shift() as string;
    order.push(current);
    for (const edge of graph.edges) {
      if (edge.source !== current || !indegree.has(edge.target)) continue;
      const left = (indegree.get(edge.target) ?? 0) - 1;
      indegree.set(edge.target, left);
      if (left === 0) {
        ready.push(edge.target);
        ready.sort((a, b) => ids.indexOf(a) - ids.indexOf(b));
      }
    }
  }
  return order.length === ids.length ? order : null;
}

function issue(code: string, message: string, where: Partial<Pick<ValidationIssue, "node_id" | "edge_id" | "param" | "severity">> = {}): ValidationIssue {
  return { code, message, severity: where.severity ?? "error", node_id: where.node_id ?? null, edge_id: where.edge_id ?? null, param: where.param ?? null };
}

/** Every problem of the graph, like the server reports them. */
export function validateGraph(graph: WorkflowGraph, catalog: Catalog, trigger: WorkflowTrigger = "manual"): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (graph.nodes.length > MAX_NODES) issues.push(issue("too_many_nodes", `Une automatisation a au maximum ${MAX_NODES} étapes.`));
  if (graph.edges.length > MAX_EDGES) issues.push(issue("too_many_edges", `Une automatisation a au maximum ${MAX_EDGES} liens.`));
  const byId = new Map<string, GraphNode>();
  for (const node of graph.nodes) {
    if (byId.has(node.id)) {
      issues.push(issue("duplicate_node_id", "Deux étapes ont le même identifiant.", { node_id: node.id }));
      continue;
    }
    byId.set(node.id, node);
    const type = catalog.get(node.type);
    if (!type) {
      issues.push(issue("unknown_node_type", "Type d'étape inconnu.", { node_id: node.id }));
      continue;
    }
    if (!type.available) issues.push(issue("node_unavailable", `${type.label} n'est pas disponible : ${type.unavailable_reason ?? "non configuré sur ce serveur."}`, { node_id: node.id }));
    for (const [name, value] of Object.entries(node.params)) {
      const param = type.params.find((p) => p.name === name);
      if (!param) issues.push(issue("unknown_param", `Paramètre inconnu "${name}".`, { node_id: node.id, param: name }));
      else {
        const problem = paramProblem(param, value);
        if (problem) issues.push(issue("invalid_param", `${param.label} ${problem}.`, { node_id: node.id, param: name }));
      }
    }
    for (const param of type.params) {
      if (param.required && param.default === null && isBlank(node.params[param.name])) {
        issues.push(issue("missing_param", `${param.label} est obligatoire.`, { node_id: node.id, param: param.name }));
      }
    }
    if (node.type === "resize") {
      const { width, height, mode } = node.params;
      if (isBlank(width) && isBlank(height)) issues.push(issue("missing_param", "Indique une largeur, une hauteur ou les deux.", { node_id: node.id, param: "width" }));
      else if (mode === "exact" && (isBlank(width) || isBlank(height)))
        issues.push(issue("missing_param", "Le mode exact demande une largeur et une hauteur.", { node_id: node.id, param: isBlank(height) ? "height" : "width" }));
    }
  }

  const connected = new Set<string>();
  const valid: GraphEdge[] = [];
  for (const edge of graph.edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target) {
      issues.push(issue("unknown_node", "Un lien renvoie à une étape qui n'existe pas.", { edge_id: edge.id }));
      continue;
    }
    if (edge.source === edge.target) {
      issues.push(issue("cycle", "Une étape ne peut pas être reliée à elle-même.", { edge_id: edge.id, node_id: edge.source }));
      continue;
    }
    const sourceType = catalog.get(source.type);
    const targetType = catalog.get(target.type);
    if (!sourceType || !targetType) continue;
    const out = sourceType.outputs.find((port) => port.name === edge.source_port);
    const input = targetType.inputs.find((port) => port.name === edge.target_port);
    if (!out || !input) {
      issues.push(issue("unknown_port", "Un lien utilise un point de connexion qui n'existe pas.", { edge_id: edge.id, node_id: out ? edge.target : edge.source }));
      continue;
    }
    if (out.type !== input.type) {
      issues.push(issue("incompatible_ports", `Une sortie ${out.type} ne peut pas être reliée à une entrée ${input.type}.`, { edge_id: edge.id, node_id: edge.target }));
      continue;
    }
    const key = `${edge.target}\u0000${edge.target_port}`;
    if (connected.has(key)) {
      issues.push(issue("input_already_connected", `L'entrée ${input.label.toLowerCase()} a déjà un lien.`, { edge_id: edge.id, node_id: edge.target }));
      continue;
    }
    connected.add(key);
    valid.push(edge);
  }

  for (const node of byId.values()) {
    const type = catalog.get(node.type);
    if (!type) continue;
    for (const port of type.inputs) {
      if (port.required && !connected.has(`${node.id}\u0000${port.name}`)) {
        issues.push(issue("missing_input", `L'entrée ${port.label.toLowerCase()} doit être reliée.`, { node_id: node.id }));
      }
    }
    if (node.type === "watermark" && !connected.has(`${node.id}\u0000text`) && isBlank(node.params.text)) {
      issues.push(issue("missing_param", "Écris un texte ou relie une entrée de texte.", { node_id: node.id, param: "text" }));
    }
  }

  const cleanGraph: WorkflowGraph = { nodes: [...byId.values()], edges: valid };
  const order = topologicalOrder(cleanGraph);
  if (order === null) {
    const inCycle = cleanGraph.nodes.filter((node) => valid.some((e) => e.source === node.id && reaches(cleanGraph, e.target, node.id)));
    for (const node of inCycle) issues.push(issue("cycle", "Cette étape fait partie d'une boucle : les liens ne doivent pas boucler.", { node_id: node.id }));
  }
  const outputs = cleanGraph.nodes.filter((node) => node.type === OUTPUT_NODE);
  if (outputs.length === 0) issues.push(issue("no_output", "Ajoute une étape « Enregistrer dans la bibliothèque » : sinon rien ne serait enregistré."));
  if (trigger === "media_import" && !cleanGraph.nodes.some((node) => node.type === MEDIA_INPUT_NODE && isBlank(node.params.media_id))) {
    issues.push(issue("trigger_input_missing", "Une automatisation à l'import demande une étape « Image de la bibliothèque » sans image choisie : elle reçoit l'image importée."));
  }
  if (order !== null && outputs.length > 0) {
    const useful = new Set<string>();
    const stack = outputs.map((node) => node.id);
    while (stack.length > 0) {
      const current = stack.pop() as string;
      if (useful.has(current)) continue;
      useful.add(current);
      for (const edge of valid) if (edge.target === current) stack.push(edge.source);
    }
    for (const node of cleanGraph.nodes) {
      if (!useful.has(node.id)) issues.push(issue("unused_node", "Cette étape ne mène à aucune étape « Enregistrer dans la bibliothèque » : elle sera ignorée.", { node_id: node.id, severity: "warning" }));
    }
  }
  return issues;
}

export const hasErrors = (issues: readonly ValidationIssue[]) => issues.some((item) => item.severity === "error");

/** Media input nodes without an image of their own: the run needs an input image. */
export function needsRunInput(graph: WorkflowGraph): boolean {
  return graph.nodes.some((node) => node.type === MEDIA_INPUT_NODE && isBlank(node.params.media_id));
}

/** Arranges the nodes in columns by depth (for graphs without positions, and the "Tidy" action). */
export function layoutByDepth(graph: WorkflowGraph): WorkflowGraph {
  const order = topologicalOrder(graph) ?? graph.nodes.map((node) => node.id);
  const depth = new Map<string, number>();
  for (const nodeId of order) {
    const parents = graph.edges.filter((edge) => edge.target === nodeId).map((edge) => depth.get(edge.source) ?? 0);
    depth.set(nodeId, parents.length > 0 ? Math.max(...parents) + 1 : 0);
  }
  const rows = new Map<number, number>();
  const positions = new Map<string, { x: number; y: number }>();
  for (const nodeId of order) {
    const column = depth.get(nodeId) ?? 0;
    const row = rows.get(column) ?? 0;
    rows.set(column, row + 1);
    positions.set(nodeId, { x: 24 + column * (NODE_WIDTH + 64), y: 24 + row * (NODE_HEIGHT + 40) });
  }
  return { ...graph, nodes: graph.nodes.map((node) => ({ ...node, position: positions.get(node.id) ?? node.position })) };
}
