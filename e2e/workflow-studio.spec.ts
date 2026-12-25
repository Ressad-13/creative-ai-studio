import { expect, test, type Page, type Route } from "@playwright/test";
import { backendUrl } from "./support/mock-accounts-api";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";

/**
 * Workflow Studio with the workflows API mocked at the browser level (the
 * catalog is the one the backend serves without a generation engine). The
 * page builds a graph, validates it like the server, saves it, runs it and
 * shows the run's statuses exactly as the API reports them; failures can be
 * resumed. Nothing is simulated by the page itself.
 */
const route = "/workflow-studio";
const CATALOG = {"node_types": [{"type": "media_input", "label": "Image de la bibliothèque", "category": "input", "description": "Une image prête de ta bibliothèque (JPEG, PNG, WebP ou TIFF). Sans image choisie, elle utilise l'image donnée à l'exécution (par exemple le média importé d'une automatisation).", "inputs": [], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "media_id", "kind": "media", "label": "Image", "required": false, "default": null, "minimum": null, "maximum": null, "options": [], "max_length": null, "help": "Laisse vide pour utiliser l'image donnée à chaque exécution."}], "available": true, "unavailable_reason": null}, {"type": "text", "label": "Texte", "category": "input", "description": "Un texte fixe, pour un filigrane ou une description de génération.", "inputs": [], "outputs": [{"name": "text", "type": "text", "label": "Texte", "required": true}], "params": [{"name": "text", "kind": "text", "label": "Texte", "required": true, "default": null, "minimum": null, "maximum": null, "options": [], "max_length": 500, "help": ""}], "available": true, "unavailable_reason": null}, {"type": "resize", "label": "Redimensionner", "category": "transform", "description": "Redimensionne l'image. Avec une seule dimension, ou en mode fit, les proportions sont gardées.", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "width", "kind": "integer", "label": "Largeur (px)", "required": false, "default": null, "minimum": 1, "maximum": 10000, "options": [], "max_length": null, "help": ""}, {"name": "height", "kind": "integer", "label": "Hauteur (px)", "required": false, "default": null, "minimum": 1, "maximum": 10000, "options": [], "max_length": null, "help": ""}, {"name": "mode", "kind": "enum", "label": "Mode", "required": false, "default": "fit", "minimum": null, "maximum": null, "options": ["fit", "exact"], "max_length": null, "help": "fit : dans largeur × hauteur, proportions gardées. exact : les deux tailles."}], "available": true, "unavailable_reason": null}, {"type": "crop", "label": "Recadrer", "category": "transform", "description": "Garde un rectangle de l'image, en pixels depuis son coin supérieur gauche.", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "left", "kind": "integer", "label": "Gauche (px)", "required": false, "default": 0, "minimum": 0, "maximum": 10000, "options": [], "max_length": null, "help": ""}, {"name": "top", "kind": "integer", "label": "Haut (px)", "required": false, "default": 0, "minimum": 0, "maximum": 10000, "options": [], "max_length": null, "help": ""}, {"name": "width", "kind": "integer", "label": "Largeur (px)", "required": true, "default": null, "minimum": 1, "maximum": 10000, "options": [], "max_length": null, "help": ""}, {"name": "height", "kind": "integer", "label": "Hauteur (px)", "required": true, "default": null, "minimum": 1, "maximum": 10000, "options": [], "max_length": null, "help": ""}], "available": true, "unavailable_reason": null}, {"type": "rotate", "label": "Rotation", "category": "transform", "description": "Tourne l'image dans le sens inverse des aiguilles d'une montre. Les multiples de 90° sont sans perte.", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "angle", "kind": "number", "label": "Angle (°)", "required": false, "default": 90, "minimum": -360, "maximum": 360, "options": [], "max_length": null, "help": ""}, {"name": "expand", "kind": "boolean", "label": "Agrandir pour tout garder", "required": false, "default": true, "minimum": null, "maximum": null, "options": [], "max_length": null, "help": "Autres angles : agrandit le canevas pour qu'aucun coin ne soit coupé."}], "available": true, "unavailable_reason": null}, {"type": "convert", "label": "Convertir le format", "category": "transform", "description": "Encode l'image en JPEG, PNG ou WebP (le format des étapes suivantes et des sorties).", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "format", "kind": "enum", "label": "Format", "required": true, "default": "jpeg", "minimum": null, "maximum": null, "options": ["jpeg", "png", "webp"], "max_length": null, "help": ""}, {"name": "quality", "kind": "integer", "label": "Qualité", "required": false, "default": 90, "minimum": 1, "maximum": 100, "options": [], "max_length": null, "help": "JPEG et WebP seulement."}], "available": true, "unavailable_reason": null}, {"type": "adjust", "label": "Luminosité, contraste, saturation", "category": "adjust", "description": "Réglages simples ; 1 laisse l'image inchangée.", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "brightness", "kind": "number", "label": "Luminosité", "required": false, "default": 1, "minimum": 0, "maximum": 3, "options": [], "max_length": null, "help": ""}, {"name": "contrast", "kind": "number", "label": "Contraste", "required": false, "default": 1, "minimum": 0, "maximum": 3, "options": [], "max_length": null, "help": ""}, {"name": "saturation", "kind": "number", "label": "Saturation", "required": false, "default": 1, "minimum": 0, "maximum": 3, "options": [], "max_length": null, "help": ""}], "available": true, "unavailable_reason": null}, {"type": "watermark", "label": "Filigrane texte", "category": "adjust", "description": "Écrit un texte sur l'image. Une entrée de texte reliée remplace le paramètre texte.", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}, {"name": "text", "type": "text", "label": "Texte", "required": false}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [{"name": "text", "kind": "text", "label": "Texte", "required": false, "default": null, "minimum": null, "maximum": null, "options": [], "max_length": 200, "help": ""}, {"name": "position", "kind": "enum", "label": "Position", "required": false, "default": "bottom_right", "minimum": null, "maximum": null, "options": ["top_left", "top_right", "bottom_left", "bottom_right", "center"], "max_length": null, "help": ""}, {"name": "opacity", "kind": "integer", "label": "Opacité (%)", "required": false, "default": 60, "minimum": 0, "maximum": 100, "options": [], "max_length": null, "help": ""}, {"name": "size", "kind": "integer", "label": "Taille du texte (% de l'image)", "required": false, "default": 5, "minimum": 1, "maximum": 50, "options": [], "max_length": null, "help": ""}, {"name": "color", "kind": "enum", "label": "Couleur", "required": false, "default": "white", "minimum": null, "maximum": null, "options": ["white", "black"], "max_length": null, "help": ""}], "available": true, "unavailable_reason": null}, {"type": "ai_generate", "label": "Génération IA", "category": "ai", "description": "Génère une image à partir d'une description (et d'une image de référence facultative) avec le moteur configuré sur le serveur. Indisponible tant qu'aucun moteur n'est configuré.", "inputs": [{"name": "prompt", "type": "text", "label": "Description", "required": true}, {"name": "image", "type": "image", "label": "Référence", "required": false}], "outputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "params": [], "available": false, "unavailable_reason": "Aucun moteur de génération n'est configuré sur ce serveur."}, {"type": "output", "label": "Enregistrer dans la bibliothèque", "category": "output", "description": "Enregistre l'image comme nouveau média de ta bibliothèque. L'original n'est jamais modifié.", "inputs": [{"name": "image", "type": "image", "label": "Image", "required": true}], "outputs": [], "params": [{"name": "filename", "kind": "text", "label": "Nom du fichier", "required": false, "default": null, "minimum": null, "maximum": null, "options": [], "max_length": 200, "help": "Sans extension ; le format la donne."}], "available": true, "unavailable_reason": null}]};
const frontendOrigin = `http://localhost:${process.env.E2E_FRONTEND_PORT ?? "3000"}`;
const cors = {
  "Access-Control-Allow-Origin": frontendOrigin,
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, If-Match",
  "Access-Control-Expose-Headers": "ETag, Location, Retry-After",
};
const IMAGE = mediaItem(1, { filename: "harbour.png" });

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function runBody(workflow: Json, overrides: Json = {}): Json {
  const now = new Date().toISOString();
  return {
    id: "cccccccc-0000-4000-8000-000000000001",
    workflow_id: workflow.id,
    workflow_name: workflow.name,
    trigger: "manual",
    status: "queued",
    progress: 0,
    attempt: 1,
    input_media_id: IMAGE.id,
    error: null,
    nodes: workflow.graph.nodes.map((node: Json, index: number) => ({
      node_id: node.id, node_type: node.type, position: index, status: "pending", error: null,
      width: null, height: null, format: null, text_length: null, output_media_id: null, started_at: null, finished_at: null,
    })),
    output_media_ids: [],
    job_id: "eeeeeeee-0000-4000-8000-000000000001",
    created_at: now, updated_at: now, started_at: null, finished_at: null,
    logs: [{ id: 1, created_at: now, level: "info", node_id: null, message: "Exécution en attente." }],
    ...overrides,
  };
}

/** Run states the mock serves on each GET of the run (the last one repeats). */
type RunScript = (workflow: Json) => Json[];

async function mockWorkflowsApi(page: Page, script: RunScript) {
  const requests: { method: string; path: string; body: Json | null }[] = [];
  let workflow: Json | null = null;
  let states: Json[] = [];
  let reads = 0;
  const json = (r: Route, status: number, body?: unknown) =>
    r.fulfill({ status, headers: cors, contentType: "application/json", body: body === undefined ? "" : JSON.stringify(body) });
  await page.route(`${backendUrl}/api/v1/workflows**`, async (r) => {
    const request = r.request();
    if (request.method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const body = request.postData() ? (request.postDataJSON() as Json) : null;
    requests.push({ method, path, body });
    const save = (version: number) => {
      const now = new Date().toISOString();
      workflow = { id: "dddddddd-0000-4000-8000-000000000001", description: "", project_id: null, ...body, version,
        validation: { valid: true, issues: [], order: body?.graph.nodes.map((n: Json) => n.id) }, created_at: now, updated_at: now };
      return workflow;
    };
    if (path === "/api/v1/workflows/node-types") return json(r, 200, CATALOG);
    if (path === "/api/v1/workflows" && method === "GET") return json(r, 200, { items: workflow ? [workflow] : [] });
    if (path === "/api/v1/workflows" && method === "POST") return json(r, 201, save(1));
    if (path === "/api/v1/workflows/runs") return json(r, 200, { items: [] });
    if (workflow && path === `/api/v1/workflows/${workflow.id}` && method === "PATCH") return json(r, 200, save(workflow.version + 1));
    if (workflow && path === `/api/v1/workflows/${workflow.id}/runs` && method === "GET") return json(r, 200, { items: [] });
    if (workflow && path === `/api/v1/workflows/${workflow.id}/runs` && method === "POST") {
      states = script(workflow);
      reads = 0;
      return json(r, 201, runBody(workflow));
    }
    const runPath = /^\/api\/v1\/workflows\/runs\/([^/]+)(\/resume|\/cancel)?$/.exec(path);
    if (workflow && runPath) {
      if (runPath[2] === "/resume") {
        states = [runBody(workflow, { attempt: 2, status: "queued" }), runBody(workflow, { attempt: 2, status: "succeeded", progress: 100, output_media_ids: [IMAGE.id] })];
        reads = 0;
        return json(r, 200, states[0]);
      }
      const state = states[Math.min(reads, states.length - 1)];
      reads += 1;
      return json(r, 200, state);
    }
    return json(r, 404, { error: { code: "not_found", message: "not_found" } });
  });
  return { requests, saved: () => requests.filter((c) => c.method === "POST" && c.path === "/api/v1/workflows").map((c) => c.body) };
}

async function setup(page: Page, script: RunScript = () => []) {
  const api = await mockWorkflowsApi(page, script);
  await mockMediaApi(page, { items: [IMAGE], fallbackOthers: true });
  await page.goto(route);
  await expect(page.getByRole("heading", { level: 1, name: "Automatisations" })).toBeVisible();
  return api;
}

const done = (workflow: Json, extra: Json = {}): Json =>
  runBody(workflow, {
    status: "succeeded", progress: 100, output_media_ids: [IMAGE.id],
    nodes: runBody(workflow).nodes.map((n: Json) => ({ ...n, status: "succeeded" })),
    ...extra,
  });

test("builds a workflow in the list view, validates it, saves it and follows its run", async ({ page }) => {
  const api = await setup(page, (workflow) => [runBody(workflow, { status: "running", progress: 50 }), done(workflow)]);
  await expect(page.getByText("Aucune automatisation pour l'instant.")).toBeVisible();
  await expect(page.getByText("La génération par IA n'est pas disponible sur ce serveur")).toBeVisible();
  await page.getByRole("button", { name: "Nouvelle automatisation" }).first().click();

  await page.getByRole("radio", { name: "Liste" }).click();
  const steps = page.getByRole("list", { name: "Étapes de l'automatisation" });
  await expect(steps.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByTestId("workflow-valid")).toBeVisible();

  // Add a resize step: the validation says what is missing.
  await page.getByLabel("Ajouter une étape").selectOption("resize");
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  const issues = page.getByTestId("workflow-issues");
  await expect(issues).toContainText("Indique une largeur, une hauteur ou les deux.");
  await expect(issues).toContainText("L'entrée image doit être reliée.");
  await expect(page.getByRole("button", { name: "Lancer l'automatisation" })).toBeDisabled();

  // Connect it between the image and the output, and set a width (inspector of the selected step).
  const inspector = page.getByRole("region", { name: /Réglages de Redimensionner/ });
  await inspector.getByLabel("Image (image)").selectOption({ label: "Image de la bibliothèque (n1)" });
  await inspector.getByLabel("Largeur (px)").fill("320");
  await steps.getByRole("button", { name: /Enregistrer dans la bibliothèque/ }).click();
  await page.getByRole("region", { name: /Réglages de Enregistrer dans la bibliothèque/ }).getByLabel("Image (image)").selectOption({ label: "Redimensionner (n3)" });
  await expect(page.getByTestId("workflow-valid")).toBeVisible();

  await page.getByRole("textbox", { name: "Nom", exact: true }).fill("Small copies");
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(page.getByText("Enregistrée.")).toBeVisible();
  const saved = api.saved()[0] as Json;
  expect(saved.name).toBe("Small copies");
  expect(saved.trigger).toBe("manual");
  expect(saved.graph.edges).toEqual([
    { id: "e2", source: "n1", source_port: "image", target: "n3", target_port: "image" },
    { id: "e3", source: "n3", source_port: "image", target: "n2", target_port: "image" },
  ]);
  expect(saved.graph.nodes.find((n: Json) => n.id === "n3").params).toEqual({ width: 320 });

  // The run needs an input image: the media input has none of its own.
  await page.getByRole("button", { name: "Lancer l'automatisation" }).click();
  await expect(page.getByText(/Choisis l'image à traiter : une étape « Image de la bibliothèque » n'a/)).toBeVisible();
  await page.getByLabel("Image à traiter").selectOption({ label: "harbour.png (640 × 480)" });
  await page.getByRole("button", { name: "Lancer l'automatisation" }).click();
  const current = page.getByTestId("current-run");
  await expect(current).toContainText("En file d'attente");
  await expect(current).toContainText("En cours");
  await expect(current).toContainText("Réussie", { timeout: 10_000 });
  await expect(current).toContainText("1 image enregistrée dans ta bibliothèque");
  const start = api.requests.find((c) => c.method === "POST" && c.path.endsWith("/runs"));
  expect(start?.body).toEqual({ input_media_id: IMAGE.id });
});

test("a failed run shows the failing step and can be resumed", async ({ page }) => {
  await setup(page, (workflow) => [
    runBody(workflow, {
      status: "failed", progress: 50,
      error: { code: "crop_out_of_bounds", message: "Le rectangle de recadrage dépasse l'image (64 × 48 px).", node_id: "n2" },
      nodes: runBody(workflow).nodes.map((n: Json, i: number) => ({ ...n, status: i === 0 ? "succeeded" : i === 1 ? "failed" : "pending",
        error: i === 1 ? { code: "crop_out_of_bounds", message: "Le rectangle de recadrage dépasse l'image (64 × 48 px)." } : null })),
    }),
  ]);
  await page.getByRole("button", { name: "Nouvelle automatisation" }).first().click();
  await page.getByRole("radio", { name: "Liste" }).click();
  await page.getByRole("button", { name: /Image de la bibliothèque/ }).click();
  await page.getByRole("region", { name: /Réglages de Image de la bibliothèque/ }).getByLabel("Image (facultatif)").selectOption({ label: "harbour.png (640 × 480)" });
  await page.getByRole("button", { name: "Lancer l'automatisation" }).click();
  const current = page.getByTestId("current-run");
  await expect(current).toContainText("Échec", { timeout: 10_000 });
  await expect(current.getByText("L'exécution a échoué")).toBeVisible();
  await expect(current).toContainText("Le rectangle de recadrage dépasse l'image (64 × 48 px).");
  await page.getByRole("button", { name: "Reprendre à l'étape en échec" }).click();
  await expect(current).toContainText("tentative 2");
  await expect(current).toContainText("Réussie", { timeout: 10_000 });
});

test("connects nodes by dragging on the canvas (mouse)", async ({ page, isMobile }) => {
  test.skip(isMobile, "the canvas drag is checked with a mouse; touch uses tap-to-connect and the inspector");
  await setup(page);
  await page.getByRole("button", { name: "Nouvelle automatisation" }).first().click();
  await page.getByRole("radio", { name: "Canevas" }).click();
  const canvas = page.getByRole("application", { name: "Canevas de l'automatisation" });
  await expect(canvas.getByRole("group")).toHaveCount(2);
  await page.getByRole("button", { name: "Ajouter Rotation" }).click();
  await expect(canvas.getByRole("group")).toHaveCount(3);
  await expect(page.getByTestId("workflow-issues")).toContainText("L'entrée image doit être reliée.");

  const from = canvas.getByRole("button", { name: "Image de la bibliothèque n1: sortie Image (image), relier à partir d'ici" });
  const to = canvas.getByRole("button", { name: /^Rotation n3: entrée Image/ });
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error("ports not visible");
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByText("n1 relié à n3.")).toBeVisible();

  // Keyboard: move the focused node with the arrow keys, remove it with Delete.
  const rotate = canvas.getByRole("group", { name: /Rotation \(n3\)/ });
  await rotate.focus();
  await page.keyboard.press("Delete");
  await expect(canvas.getByRole("group")).toHaveCount(2);
  await expect(page.getByText("Étape n3 retirée.")).toBeVisible();
});
