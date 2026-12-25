import type { Page, Route } from "@playwright/test";
import { backendUrl } from "./mock-accounts-api";

/**
 * Browser-level stand-in for the generation API (backend/app/api/routes/generation.py):
 * GET /engines (empty by default, like a server without an engine), POST
 * (503 generation_engine_unavailable without an engine, 201 otherwise), list,
 * get and cancel. Statuses only change when the test says so (`advance`):
 * the page must show what the API reports, nothing more. Use it together with
 * mockMediaApi(page, { fallbackOthers: true }), registered after it.
 */
const frontendOrigin = `http://localhost:${process.env.E2E_FRONTEND_PORT ?? "3000"}`;
const cors = {
  "Access-Control-Allow-Origin": frontendOrigin,
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, If-Match",
  "Access-Control-Expose-Headers": "ETag, Location, Retry-After",
};

export interface MockGeneration {
  id: string;
  kind: "image" | "video";
  prompt: string;
  parameters: Record<string, unknown>;
  input_media_ids: string[];
  project_id: string | null;
  engine: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  progress: number;
  result_media_id: string | null;
  error: { code: string; message: string } | null;
  job_id: string;
  created_at: string;
  updated_at: string;
}

export function generationItem(index: number, overrides: Partial<MockGeneration> = {}): MockGeneration {
  const created = new Date(Date.UTC(2026, 11, 7, 12, 0, 0) - index * 60_000).toISOString();
  return {
    id: `aaaaaaaa-0000-4000-8000-${String(index).padStart(12, "0")}`,
    kind: "image",
    prompt: `Prompt ${index}`,
    parameters: {},
    input_media_ids: [],
    project_id: null,
    engine: "test-engine",
    status: "succeeded",
    progress: 100,
    result_media_id: null,
    error: null,
    job_id: `bbbbbbbb-0000-4000-8000-${String(index).padStart(12, "0")}`,
    created_at: created,
    updated_at: created,
    ...overrides,
  };
}

export async function mockGenerationApi(page: Page, { kinds = [] as ("image" | "video")[], items = [] as MockGeneration[] } = {}) {
  const store = new Map(items.map((item) => [item.id, { ...item }]));
  const requests: { method: string; path: string; body: unknown }[] = [];
  let created = 0;
  const json = (route: Route, status: number, body?: unknown) =>
    route.fulfill({ status, headers: cors, contentType: "application/json", body: body === undefined ? "" : JSON.stringify(body) });
  const error = (route: Route, status: number, code: string, message = code) => json(route, status, { error: { code, message } });

  await page.route(`${backendUrl}/api/v1/generations**`, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const body = request.postData() ? request.postDataJSON() : null;
    requests.push({ method, path: `${path}${url.search}`, body });
    let match: RegExpExecArray | null;
    if (path === "/api/v1/generations/engines" && method === "GET") {
      return json(route, 200, { available_kinds: kinds, engines: kinds.length ? [{ name: "test-engine", kinds }] : [] });
    }
    if (path === "/api/v1/generations" && method === "GET") {
      const kind = url.searchParams.get("kind");
      const list = [...store.values()].filter((item) => !kind || item.kind === kind).sort((a, b) => b.created_at.localeCompare(a.created_at));
      return json(route, 200, { items: list, next_cursor: null });
    }
    if (path === "/api/v1/generations" && method === "POST") {
      if (!kinds.includes(body.kind)) return error(route, 503, "generation_engine_unavailable", "Aucun moteur de génération n'est configuré sur ce serveur.");
      created += 1;
      const now = new Date().toISOString();
      const item = generationItem(900 + created, {
        prompt: body.prompt,
        parameters: body.parameters ?? {},
        status: "queued",
        progress: 0,
        created_at: now,
        updated_at: now,
      });
      store.set(item.id, item);
      return json(route, 201, item);
    }
    if ((match = /^\/api\/v1\/generations\/([^/]+)\/cancel$/.exec(path)) && method === "POST") {
      const item = store.get(match[1]);
      if (!item) return error(route, 404, "not_found");
      if (item.status !== "queued" && item.status !== "running") return error(route, 409, "generation_not_cancellable");
      Object.assign(item, { status: "cancelled", updated_at: new Date().toISOString() });
      return json(route, 200, item);
    }
    if ((match = /^\/api\/v1\/generations\/([^/]+)$/.exec(path)) && method === "GET") {
      const item = store.get(match[1]);
      return item ? json(route, 200, item) : error(route, 404, "not_found");
    }
    return error(route, 404, "not_found");
  });

  return {
    requests,
    store,
    posts: () => requests.filter((call) => call.method === "POST" && call.path === "/api/v1/generations").map((call) => call.body),
    /** Changes a generation as the engine would report it. */
    advance(id: string, change: Partial<MockGeneration>) {
      const item = store.get(id);
      if (item) Object.assign(item, change, { updated_at: new Date().toISOString() });
    },
  };
}
