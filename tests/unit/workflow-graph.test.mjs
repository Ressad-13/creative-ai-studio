// Unit tests for Workflow Studio (src/services/workflows): graph editing and
// validation (same rules as backend/app/services/workflows_graph.py), the
// payload parsers, and the API client with its error messages.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { createFakeFetch, errorResponse, jsonResponse, tokens } from "./support/fake-fetch.mjs";

const graph = await import("../../src/services/workflows/graph.ts");
const parsers = await import("../../src/services/workflows/parsers.ts");
const { createWorkflowService, describeWorkflowError, workflowPaths } = await import("../../src/services/workflows/workflows-api.ts");
const { createApiClient, ApiError } = await import("../../src/services/api/client.ts");
const { SessionManager } = await import("../../src/services/auth/session-manager.ts");
const { createMemoryTokenStore } = await import("../../src/services/auth/token-storage.ts");

// The catalog served by the backend (GET /api/v1/workflows/node-types, no engine configured).
const CATALOG_BODY = {"node_types": [{"type": "media_input", "label": "Image from library", "category": "input", "description": "A ready image of your media library (JPEG, PNG, WebP or TIFF). Without a chosen image, it uses the image given to the run (for example the imported media of an automation).", "inputs": [], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "media_id", "kind": "media", "label": "Image", "required": false, "default": null, "minimum": null, "maximum": null, "options": [], "max_length": null, "help": "Leave empty to use the image given to each run."}], "available": true, "unavailable_reason": null}, {"type": "text", "label": "Texte", "category": "input", "description": "A fixed text, for a watermark or a generation prompt.", "inputs": [], "outputs": [{"name": "text", "type": "text", "label": "Texte", "required": true}], "params": [{"name": "text", "kind": "text", "label": "Texte", "required": true, "default": null, "minimum": null, "maximum": null, "options": [], "max_length": 500, "help": ""}], "available": true, "unavailable_reason": null}, {"type": "resize", "label": "Resize", "category": "transform", "description": "Resizes the image. With one dimension, or in fit mode, the proportions are kept.", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "width", "kind": "integer", "label": "Largeur (px)", "required": false, "default": null, "minimum": 1, "maximum": 10000, "options": [], "max_length": null, "help": ""}, {"name": "height", "kind": "integer", "label": "Hauteur (px)", "required": false, "default": null, "minimum": 1, "maximum": 10000, "options": [], "max_length": null, "help": ""}, {"name": "mode", "kind": "enum", "label": "Mode", "required": false, "default": "fit", "minimum": null, "maximum": null, "options": ["fit", "exact"], "max_length": null, "help": "fit: within width \u00d7 height, proportions kept. exact: both sizes."}], "available": true, "unavailable_reason": null}, {"type": "crop", "label": "Recadrer", "category": "transform", "description": "Keeps a rectangle of the image, in pixels from its top-left corner.", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "left", "kind": "integer", "label": "Left (px)", "required": false, "default": 0, "minimum": 0, "maximum": 10000, "options": [], "max_length": null, "help": ""}, {"name": "top", "kind": "integer", "label": "Top (px)", "required": false, "default": 0, "minimum": 0, "maximum": 10000, "options": [], "max_length": null, "help": ""}, {"name": "width", "kind": "integer", "label": "Largeur (px)", "required": true, "default": null, "minimum": 1, "maximum": 10000, "options": [], "max_length": null, "help": ""}, {"name": "height", "kind": "integer", "label": "Hauteur (px)", "required": true, "default": null, "minimum": 1, "maximum": 10000, "options": [], "max_length": null, "help": ""}], "available": true, "unavailable_reason": null}, {"type": "rotate", "label": "Rotation", "category": "transform", "description": "Rotates the image counter-clockwise. Multiples of 90\u00b0 are lossless.", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "angle", "kind": "number", "label": "Angle (\u00b0)", "required": false, "default": 90, "minimum": -360, "maximum": 360, "options": [], "max_length": null, "help": ""}, {"name": "expand", "kind": "boolean", "label": "Enlarge to fit", "required": false, "default": true, "minimum": null, "maximum": null, "options": [], "max_length": null, "help": "Other angles: enlarge the canvas so that no corner is cut."}], "available": true, "unavailable_reason": null}, {"type": "convert", "label": "Convert format", "category": "transform", "description": "Encodes the image as JPEG, PNG or WebP (the format of the next steps and outputs).", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "format", "kind": "enum", "label": "Format", "required": true, "default": "jpeg", "minimum": null, "maximum": null, "options": ["jpeg", "png", "webp"], "max_length": null, "help": ""}, {"name": "quality", "kind": "integer", "label": "Qualité", "required": false, "default": 90, "minimum": 1, "maximum": 100, "options": [], "max_length": null, "help": "JPEG and WebP only."}], "available": true, "unavailable_reason": null}, {"type": "adjust", "label": "Brightness, contrast, saturation", "category": "adjust", "description": "Simple adjustments; 1 leaves the image unchanged.", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "brightness", "kind": "number", "label": "Luminosité", "required": false, "default": 1, "minimum": 0, "maximum": 3, "options": [], "max_length": null, "help": ""}, {"name": "contrast", "kind": "number", "label": "Contraste", "required": false, "default": 1, "minimum": 0, "maximum": 3, "options": [], "max_length": null, "help": ""}, {"name": "saturation", "kind": "number", "label": "Saturation", "required": false, "default": 1, "minimum": 0, "maximum": 3, "options": [], "max_length": null, "help": ""}], "available": true, "unavailable_reason": null}, {"type": "watermark", "label": "Text watermark", "category": "adjust", "description": "Writes a text on the image. A connected text input replaces the text parameter.", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}, {"name": "text", "type": "text", "label": "Texte", "required": false}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "text", "kind": "text", "label": "Texte", "required": false, "default": null, "minimum": null, "maximum": null, "options": [], "max_length": 200, "help": ""}, {"name": "position", "kind": "enum", "label": "Position", "required": false, "default": "bottom_right", "minimum": null, "maximum": null, "options": ["top_left", "top_right", "bottom_left", "bottom_right", "center"], "max_length": null, "help": ""}, {"name": "opacity", "kind": "integer", "label": "Opacity (%)", "required": false, "default": 60, "minimum": 0, "maximum": 100, "options": [], "max_length": null, "help": ""}, {"name": "size", "kind": "integer", "label": "Text size (% of the image)", "required": false, "default": 5, "minimum": 1, "maximum": 50, "options": [], "max_length": null, "help": ""}, {"name": "color", "kind": "enum", "label": "Couleur", "required": false, "default": "white", "minimum": null, "maximum": null, "options": ["white", "black"], "max_length": null, "help": ""}], "available": true, "unavailable_reason": null}, {"type": "ai_generate", "label": "AI generation", "category": "ai", "description": "Generates an image from a prompt (and an optional reference image) with the engine configured on the server. Not available while no engine is configured.", "inputs": [{"name": "prompt", "type": "text", "label": "Description", "required": true}, {"name": "image", "type": "image", "label": "Reference", "required": false}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [], "available": false, "unavailable_reason": "No generation engine is configured on this server."}, {"type": "output", "label": "Enregistrer dans la bibliothèque", "category": "output", "description": "Saves the image as a new media of your library. The original is never changed.", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "outputs": [], "params": [{"name": "filename", "kind": "text", "label": "File name", "required": false, "default": null, "minimum": null, "maximum": null, "options": [], "max_length": 200, "help": "Without extension; the format gives it."}], "available": true, "unavailable_reason": null}]};
const types = parsers.parseNodeTypes(CATALOG_BODY);
const catalog = graph.catalogOf(types);
const type = (name) => catalog.get(name);
const MEDIA = "aaaaaaaa-0000-4000-8000-000000000001";

function build(...names) {
  let current = graph.emptyGraph();
  const ids = [];
  for (const name of names) {
    const added = graph.addNode(current, type(name));
    current = added.graph;
    ids.push(added.node.id);
  }
  return { graph: current, ids };
}

function chain() {
  let { graph: g, ids } = build("media_input", "resize", "output");
  g = graph.setParam(g, ids[0], "media_id", MEDIA);
  g = graph.setParam(g, ids[1], "width", 320);
  for (let i = 0; i < ids.length - 1; i += 1) {
    const result = graph.connect(g, catalog, ids[i], "image", ids[i + 1], "image");
    assert.equal(result.ok, true, result.reason);
    g = result.graph;
  }
  return { graph: g, ids };
}

const codes = (issues) => issues.map((issue) => issue.code);

describe("catalog", () => {
  it("parses the server catalog; the AI node is unavailable without an engine", () => {
    assert.ok(types.length >= 10);
    assert.equal(type("ai_generate").available, false);
    assert.match(type("ai_generate").unavailable_reason, /No generation engine/);
    assert.deepEqual(type("resize").inputs, [{ name: "image", type: "image", label: "Image", required: true }]);
    assert.throws(() => parsers.parseNodeTypes({ node_types: [{ type: "x" }] }));
  });
});

describe("graph editing", () => {
  it("adds nodes with unique ids and positions, connects them and validates", () => {
    const { graph: g, ids } = chain();
    assert.deepEqual(ids, ["n1", "n2", "n3"]);
    assert.ok(g.nodes[1].position.x > g.nodes[0].position.x);
    assert.deepEqual(g.edges.map((e) => e.id), ["e1", "e2"]);
    assert.deepEqual(graph.validateGraph(g, catalog), []);
    assert.deepEqual(graph.topologicalOrder(g), ["n1", "n2", "n3"]);
  });

  it("refuses incompatible port types, self connections and loops", () => {
    let { graph: g, ids } = build("text", "resize", "rotate");
    const typed = graph.connect(g, catalog, ids[0], "text", ids[1], "image");
    assert.equal(typed.ok, false);
    assert.match(typed.reason, /sortie text ne peut pas être reliée à une entrée image/);
    assert.equal(graph.connect(g, catalog, ids[1], "image", ids[1], "image").ok, false);
    g = graph.connect(g, catalog, ids[1], "image", ids[2], "image").graph;
    const loop = graph.connect(g, catalog, ids[2], "image", ids[1], "image");
    assert.equal(loop.ok, false);
    assert.match(loop.reason, /boucle/);
    assert.equal(graph.connect(g, catalog, ids[1], "nope", ids[2], "image").ok, false);
  });

  it("replaces the existing connection of an input and removes edges with their node", () => {
    let { graph: g, ids } = build("media_input", "media_input", "resize");
    g = graph.connect(g, catalog, ids[0], "image", ids[2], "image").graph;
    g = graph.connect(g, catalog, ids[1], "image", ids[2], "image").graph;
    assert.equal(g.edges.length, 1);
    assert.equal(graph.incoming(g, ids[2], "image").source, ids[1]);
    assert.equal(graph.removeNode(g, ids[1]).edges.length, 0);
    assert.equal(graph.disconnect(g, ids[2], "image").edges.length, 0);
  });

  it("lists candidate sources of an input without type mismatches or loops", () => {
    let { graph: g, ids } = build("media_input", "text", "resize", "watermark");
    g = graph.connect(g, catalog, ids[3], "image", ids[2], "image").graph;
    const forImage = graph.candidateSources(g, catalog, ids[3], "image").map((c) => c.node.id);
    assert.deepEqual(forImage, [ids[0]]); // the resize is downstream: it would loop
    const forText = graph.candidateSources(g, catalog, ids[3], "text").map((c) => c.node.id);
    assert.deepEqual(forText, [ids[1]]);
  });

  it("sets and clears parameters, and moves nodes within bounds", () => {
    let { graph: g, ids } = build("rotate");
    g = graph.setParam(g, ids[0], "angle", 45);
    assert.deepEqual(g.nodes[0].params, { angle: 45 });
    g = graph.setParam(g, ids[0], "angle", "");
    assert.deepEqual(g.nodes[0].params, {});
    g = graph.moveNode(g, ids[0], { x: -50, y: 12.6 });
    assert.deepEqual(g.nodes[0].position, { x: 0, y: 13 });
  });

  it("lays nodes out in columns by depth", () => {
    const { graph: g } = chain();
    const laid = graph.layoutByDepth(g);
    const xs = laid.nodes.map((n) => n.position.x);
    assert.ok(xs[0] < xs[1] && xs[1] < xs[2]);
  });
});

describe("graph validation (backend rules)", () => {
  it("reports missing inputs, missing output and invalid parameters", () => {
    let { graph: g, ids } = build("resize");
    g = graph.setParam(g, ids[0], "width", 0);
    g = graph.setParam(g, ids[0], "mode", "stretch");
    const issues = graph.validateGraph(g, catalog);
    assert.deepEqual(new Set(codes(issues)), new Set(["invalid_param", "missing_input", "no_output"]));
    assert.ok(graph.hasErrors(issues));
    const crop = build("crop").graph;
    assert.ok(graph.validateGraph(crop, catalog).some((i) => i.code === "missing_param" && i.param === "width"));
    const fractional = graph.setParam(build("resize").graph, "n1", "width", 10.5);
    assert.ok(graph.validateGraph(fractional, catalog).some((i) => i.code === "invalid_param"));
  });

  it("detects cycles in a saved graph", () => {
    const { graph: g } = build("resize", "rotate", "output");
    const link = (id, source, target) => ({ id, source, source_port: "image", target, target_port: "image" });
    const cyclic = { ...g, edges: [link("e1", "n1", "n2"), link("e2", "n2", "n1"), link("e3", "n2", "n3")] };
    const issues = graph.validateGraph(cyclic, catalog);
    assert.deepEqual(issues.filter((i) => i.code === "cycle").map((i) => i.node_id), ["n1", "n2"]);
    assert.equal(graph.topologicalOrder(cyclic), null);
  });

  it("reports incompatible ports and double connections of a saved graph", () => {
    let { graph: g, ids } = build("text", "media_input", "resize", "output");
    g = graph.connect(g, catalog, ids[2], "image", ids[3], "image").graph;
    g = { ...g, edges: [...g.edges, { id: "x1", source: ids[0], source_port: "text", target: ids[2], target_port: "image" }, { id: "x2", source: ids[1], source_port: "image", target: ids[3], target_port: "image" }] };
    const found = codes(graph.validateGraph(g, catalog));
    assert.ok(found.includes("incompatible_ports"));
    assert.ok(found.includes("input_already_connected"));
  });

  it("flags the unavailable AI node, the watermark text and unused nodes", () => {
    let { graph: g, ids } = build("text", "ai_generate", "output");
    g = graph.setParam(g, ids[0], "text", "a lighthouse");
    g = graph.connect(g, catalog, ids[0], "text", ids[1], "prompt").graph;
    g = graph.connect(g, catalog, ids[1], "image", ids[2], "image").graph;
    assert.deepEqual(codes(graph.validateGraph(g, catalog)), ["node_unavailable"]);

    let w = chain();
    const added = graph.addNode(w.graph, type("watermark"));
    let wg = graph.connect(added.graph, catalog, "n1", "image", added.node.id, "image").graph;
    const issues = graph.validateGraph(wg, catalog);
    assert.ok(issues.some((i) => i.code === "missing_param" && i.param === "text"));
    assert.ok(issues.some((i) => i.code === "unused_node" && i.severity === "warning"));
    wg = graph.setParam(wg, added.node.id, "text", "© me");
    assert.equal(graph.hasErrors(graph.validateGraph(wg, catalog)), false);
  });

  it("needs an open image input for an import automation, and a run input for it", () => {
    const { graph: g, ids } = chain();
    assert.deepEqual(codes(graph.validateGraph(g, catalog, "media_import")), ["trigger_input_missing"]);
    assert.equal(graph.needsRunInput(g), false);
    const open = graph.setParam(g, ids[0], "media_id", null);
    assert.deepEqual(graph.validateGraph(open, catalog, "media_import"), []);
    assert.equal(graph.needsRunInput(open), true);
  });
});

function run(overrides = {}) {
  return {
    id: "cccccccc-0000-4000-8000-000000000001",
    workflow_id: "dddddddd-0000-4000-8000-000000000001",
    workflow_name: "Flow",
    trigger: "manual",
    status: "running",
    progress: 50,
    attempt: 1,
    input_media_id: null,
    error: null,
    nodes: [{ node_id: "n1", node_type: "media_input", position: 0, status: "succeeded", error: null, width: 64, height: 48, format: "png", text_length: null, output_media_id: null, started_at: "2026-12-08T10:00:00Z", finished_at: "2026-12-08T10:00:01Z" }],
    output_media_ids: [],
    job_id: "eeeeeeee-0000-4000-8000-000000000001",
    created_at: "2026-12-08T10:00:00Z",
    updated_at: "2026-12-08T10:00:01Z",
    started_at: "2026-12-08T10:00:00Z",
    finished_at: null,
    logs: [{ id: 1, created_at: "2026-12-08T10:00:00Z", level: "info", node_id: null, message: "Run queued." }],
    ...overrides,
  };
}

describe("run parsers", () => {
  it("parses a run with its nodes and journal; rejects unknown statuses", () => {
    const parsed = parsers.parseRun(run());
    assert.equal(parsed.nodes[0].width, 64);
    assert.equal(parsed.logs[0].message, "Run queued.");
    assert.deepEqual(parsers.parseRun(run({ logs: undefined })).logs, []);
    assert.throws(() => parsers.parseRun(run({ status: "done" })));
    assert.throws(() => parsers.parseRun(run({ nodes: [{ ...run().nodes[0], status: "weird" }] })));
    assert.equal(parsers.isActiveRun({ status: "queued" }), true);
    assert.equal(parsers.isActiveRun({ status: "failed" }), false);
    assert.equal(parsers.isResumable({ status: "failed" }), true);
    assert.equal(parsers.isResumable({ status: "succeeded" }), false);
  });
});

describe("workflow service", () => {
  async function setup() {
    const fake = createFakeFetch();
    const client = createApiClient({ baseUrl: "https://api.test.invalid", timeoutMs: 1000, fetch: fake.fetch });
    const manager = new SessionManager({ client, store: createMemoryTokenStore() });
    fake.on("POST", "/api/v1/auth/sessions", jsonResponse(201, tokens("1")));
    await manager.signIn("ada@example.com", "correct horse battery");
    fake.calls.length = 0;
    return { fake, service: createWorkflowService(manager, { wait: async () => undefined }) };
  }

  it("reads the node types and starts a run with the input image", async () => {
    const { fake, service } = await setup();
    fake.on("GET", workflowPaths.nodeTypes, jsonResponse(200, CATALOG_BODY));
    assert.equal((await service.nodeTypes()).length, types.length);
    assert.equal(fake.calls[0].headers.Authorization, "Bearer access-1");
    fake.on("POST", "/api/v1/workflows/w1/runs", jsonResponse(201, run({ status: "queued" })));
    const started = await service.start("w1", MEDIA);
    assert.equal(started.status, "queued");
    assert.deepEqual(fake.calls[1].body, { input_media_id: MEDIA });
  });

  it("sends the version read when saving", async () => {
    const { fake, service } = await setup();
    fake.on("PATCH", "/api/v1/workflows/w1", errorResponse(409, "version_conflict", "changed"));
    await assert.rejects(service.update("w1", 3, { name: "x", description: "", graph: graph.emptyGraph(), trigger: "manual" }), (error) => {
      const view = describeWorkflowError(error);
      assert.equal(view.conflict, true);
      return true;
    });
    assert.equal(fake.calls[0].body.version, 3);
  });

  it("explains the errors without showing raw server messages", () => {
    const http = (status, code) => new ApiError("http", "raw", { status, code });
    assert.equal(describeWorkflowError(http(422, "workflow_invalid")).invalidGraph, true);
    assert.match(describeWorkflowError(http(422, "run_input_required")).message, /Choisis l'image à traiter : une étape « Image de la biblioth/);
    assert.match(describeWorkflowError(http(422, "unsupported_input")).message, /HEIC/);
    assert.match(describeWorkflowError(http(409, "run_not_resumable")).message, /Seule une exécution en échec ou annulée peut être reprise\./);
    assert.match(describeWorkflowError(new ApiError("network", "x")).message, /Impossible de joindre le serveur\. Vérifie ta connexion et ré/);
    assert.equal(describeWorkflowError(http(500, "boom")).message.includes("raw"), false);
  });
});
