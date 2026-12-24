import type { Page, Request, Route } from "@playwright/test";
import { backendUrl } from "./mock-accounts-api";
import { applyLayerOperation, LAYER_OPERATION_TYPES, layerProblem, type LayerOperationType } from "../../src/modules/photo-studio/model/layers";
import type { PhotoEditState } from "../../src/modules/photo-studio/model/state";

/**
 * Browser-level stand-in for the projects API used by the photo studio
 * (backend/app/api/routes/projects.py): projects, POST operations with
 * base_sequence (409 sequence_conflict), client_operation_id idempotency,
 * undo/redo (history.revert, nothing_to_undo, nothing_to_redo) and
 * GET photo-state replaying the effective photo operations with absolute
 * values. Use it together with mockMediaApi(page, { fallbackOthers: true }),
 * registered after it. e2e/photo-studio-live.spec.ts runs against the real backend.
 */
const frontendOrigin = `http://localhost:${process.env.E2E_FRONTEND_PORT ?? "3000"}`;
const cors = {
  "Access-Control-Allow-Origin": frontendOrigin,
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, If-Match",
  "Access-Control-Expose-Headers": "ETag, Location, Retry-After",
};

export interface MockProject {
  id: string;
  name: string;
  kind: "photo" | "video" | "audio" | "mixed";
  created_at: string;
  updated_at: string;
  version: number;
  head_sequence: number;
  deleted_at: string | null;
}

export function photoProject(index: number, overrides: Partial<MockProject> = {}): MockProject {
  return {
    id: `0b5c3a52-6a4e-4d1c-9a43-${String(index).padStart(12, "0")}`,
    name: `Project ${index}`,
    kind: "photo",
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-02T10:00:00Z",
    version: 1,
    head_sequence: 0,
    deleted_at: null,
    ...overrides,
  };
}

interface EditState {
  source_media_id: string | null;
  adjust: Record<string, number>;
  crop: { x: number; y: number; width: number; height: number; aspect_ratio: string | null };
  rotation: { quarter_turns: number; angle: number };
  flip: { horizontal: boolean; vertical: boolean };
  curves: Record<string, number[][]>;
  levels: Record<string, number>;
  hsl: Record<string, Record<string, number>>;
  detail: Record<string, number>;
  vignette: Record<string, number>;
  grade: Record<string, Record<string, number> | number>;
  lut: { name: string | null; size: number; data: string | null; intensity: number };
  layers: PhotoEditState["layers"];
  [part: string]: unknown;
}

const neutral = (): EditState => ({
  source_media_id: null,
  adjust: Object.fromEntries(
    ["exposure", "contrast", "highlights", "shadows", "whites", "blacks", "temperature", "tint", "vibrance", "saturation"].map((key) => [key, 0]),
  ),
  crop: { x: 0, y: 0, width: 1, height: 1, aspect_ratio: null },
  rotation: { quarter_turns: 0, angle: 0 },
  flip: { horizontal: false, vertical: false },
  curves: Object.fromEntries(["rgb", "red", "green", "blue"].map((name) => [name, [[0, 0], [255, 255]]])),
  levels: { black: 0, white: 255, gamma: 1, output_black: 0, output_white: 255 },
  hsl: Object.fromEntries(["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"].map((name) => [name, { hue: 0, saturation: 0, luminance: 0 }])),
  detail: { sharpness: 0, clarity: 0 },
  vignette: { amount: 0, midpoint: 50, feather: 50, roundness: 0 },
  grade: {
    shadows: { hue: 0, amount: 0, luminance: 0 },
    midtones: { hue: 0, amount: 0, luminance: 0 },
    highlights: { hue: 0, amount: 0, luminance: 0 },
    balance: 0,
  },
  lut: { name: null, size: 0, data: null, intensity: 100 },
  layers: [],
});

function apply(state: EditState, type: string, parameters: Record<string, unknown>): EditState {
  const next: EditState = structuredClone(state);
  if (type === "photo.source") next.source_media_id = String(parameters.media_id);
  if (type === "photo.adjust") Object.assign(next.adjust, parameters);
  if (type === "photo.crop") next.crop = { ...(parameters as EditState["crop"]), aspect_ratio: (parameters.aspect_ratio as string | null | undefined) ?? null };
  if (type === "photo.rotate") Object.assign(next.rotation, parameters);
  if (type === "photo.flip") Object.assign(next.flip, parameters);
  if (type === "photo.curves") Object.assign(next.curves, parameters);
  if (type === "photo.levels") next.levels = { output_black: 0, output_white: 255, ...(parameters as Record<string, number>) };
  if (type === "photo.hsl") for (const [name, range] of Object.entries(parameters)) Object.assign(next.hsl[name], range);
  if (type === "photo.detail") Object.assign(next.detail, parameters);
  if (type === "photo.vignette") Object.assign(next.vignette, parameters);
  if (type === "photo.grade") {
    for (const [name, value] of Object.entries(parameters)) {
      if (typeof value === "number") next.grade[name] = value;
      else Object.assign(next.grade[name] as Record<string, number>, value);
    }
  }
  if (type === "photo.lut") {
    if (Object.hasOwn(parameters, "lut")) Object.assign(next.lut, (parameters.lut as object | null) ?? { name: null, size: 0, data: null });
    if (typeof parameters.intensity === "number") next.lut.intensity = parameters.intensity;
  }
  if ((LAYER_OPERATION_TYPES as readonly string[]).includes(type)) {
    next.layers = applyLayerOperation({ layers: next.layers } as PhotoEditState, type as LayerOperationType, parameters).layers;
  }
  return next;
}

export interface StoredOperation {
  id: string;
  project_id: string;
  sequence: number;
  type: string;
  parameters: Record<string, unknown>;
  client_operation_id: string;
  author_device: string | null;
  created_at: string;
}

type Reply = { status: number; body?: unknown };

export interface PhotoHooks {
  /** Return a reply to override POST .../operations (e.g. a scripted conflict). */
  append?: (body: Record<string, unknown>, index: number) => Reply | undefined;
  undo?: () => Reply | undefined;
}

const KNOWN = new Set([
  "photo.source",
  "photo.adjust",
  "photo.crop",
  "photo.rotate",
  "photo.flip",
  "photo.curves",
  "photo.levels",
  "photo.hsl",
  "photo.detail",
  "photo.vignette",
  "photo.grade",
  "photo.lut",
  ...LAYER_OPERATION_TYPES,
]);

export async function mockPhotoApi(
  page: Page,
  { projects = [], hooks = {}, readyMedia = () => true }: { projects?: MockProject[]; hooks?: PhotoHooks; readyMedia?: (id: string) => boolean } = {},
) {
  const store = new Map<string, { project: MockProject; log: StoredOperation[]; states: Map<number, EditState>; effective: number[]; undone: number[] }>();
  const add = (project: MockProject) =>
    store.set(project.id, { project: { ...project }, log: [], states: new Map([[0, neutral()]]), effective: [0], undone: [] });
  projects.forEach(add);
  const requests: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  let appendIndex = 0;
  let created = 0;

  const json = (route: Route, status: number, body?: unknown) =>
    route.fulfill({ status, headers: cors, contentType: "application/json", body: body === undefined ? "" : JSON.stringify(body) });
  const error = (route: Route, status: number, code: string) => json(route, status, { error: { code, message: code } });

  const photoState = (entry: NonNullable<ReturnType<typeof store.get>>) => {
    const state = entry.states.get(entry.effective.at(-1)!)!;
    return {
      schema_version: 1,
      project_id: entry.project.id,
      head_sequence: entry.project.head_sequence,
      ...state,
      applied_sequences: entry.log.filter((operation) => operation.type.startsWith("photo.")).map((operation) => operation.sequence),
      ignored_sequences: [],
    };
  };

  const record = (entry: NonNullable<ReturnType<typeof store.get>>, type: string, parameters: Record<string, unknown>, clientId: string, device: unknown) => {
    entry.project.head_sequence += 1;
    entry.project.version += 1;
    const operation: StoredOperation = {
      id: `10000000-0000-4000-8000-${String(entry.project.head_sequence).padStart(12, "0")}`,
      project_id: entry.project.id,
      sequence: entry.project.head_sequence,
      type,
      parameters,
      client_operation_id: clientId,
      author_device: typeof device === "string" ? device : null,
      created_at: new Date().toISOString(),
    };
    entry.log.push(operation);
    return operation;
  };

  await page.route(`${backendUrl}/api/v1/projects**`, async (route) => {
    const request: Request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const body = request.postDataJSON() as Record<string, unknown> | null;
    requests.push({ method, path, body });
    let match: RegExpExecArray | null;

    if (path === "/api/v1/projects" && method === "GET") {
      const items = [...store.values()].map((entry) => entry.project).filter((project) => !project.deleted_at);
      return json(route, 200, { items, next_cursor: null });
    }
    if (path === "/api/v1/projects" && method === "POST") {
      created += 1;
      const project = photoProject(900 + created, { name: String(body?.name), kind: body?.kind as MockProject["kind"] });
      add(project);
      return json(route, 201, project);
    }
    if (!(match = /^\/api\/v1\/projects\/([^/]+)(\/.*)?$/.exec(path))) return error(route, 404, "not_found");
    const entry = store.get(match[1]);
    if (!entry) return error(route, 404, "not_found");
    const rest = match[2] ?? "";

    if (rest === "" && method === "GET") return json(route, 200, entry.project);
    if (rest === "/photo-state" && method === "GET") {
      if (entry.project.kind !== "photo") return error(route, 409, "not_a_photo_project");
      return json(route, 200, photoState(entry));
    }
    if (rest === "/operations" && method === "GET") {
      const after = Number(url.searchParams.get("after_sequence") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 50);
      return json(route, 200, { items: entry.log.filter((operation) => operation.sequence > after).slice(0, limit), next_cursor: null });
    }
    if (rest === "/operations" && method === "POST" && body) {
      const override = hooks.append?.(body, appendIndex++);
      if (override) return json(route, override.status, override.body);
      const existing = entry.log.find((operation) => operation.client_operation_id === body.client_operation_id);
      if (existing) return json(route, 200, existing);
      if (body.base_sequence !== entry.project.head_sequence) return error(route, 409, "sequence_conflict");
      const type = String(body.type);
      const parameters = body.parameters as Record<string, unknown>;
      if (type.startsWith("photo.") && !KNOWN.has(type)) return error(route, 422, "unknown_operation_type");
      if (type === "photo.source" && !readyMedia(String(parameters.media_id))) return error(route, 422, "media_not_ready");
      if ((LAYER_OPERATION_TYPES as readonly string[]).includes(type)) {
        const current = entry.states.get(entry.effective.at(-1)!)!;
        const problem = layerProblem(current.layers, type as LayerOperationType, parameters);
        if (problem) return error(route, 422, problem);
      }
      const before = entry.states.get(entry.effective.at(-1)!)!;
      const operation = record(entry, type, parameters, String(body.client_operation_id), body.author_device);
      entry.states.set(operation.sequence, apply(before, type, parameters));
      entry.effective.push(operation.sequence);
      entry.undone = [];
      return json(route, 201, operation);
    }
    if ((rest === "/operations/undo" || rest === "/operations/redo") && method === "POST" && body) {
      const undo = rest.endsWith("undo");
      const override = undo ? hooks.undo?.() : undefined;
      if (override) return json(route, override.status, override.body);
      if (body.base_sequence !== entry.project.head_sequence) return error(route, 409, "sequence_conflict");
      if (undo) {
        if (entry.effective.length <= 1) return error(route, 409, "nothing_to_undo");
        entry.undone.push(entry.effective.pop()!);
        const operation = record(entry, "history.revert", { to_sequence: entry.effective.at(-1) }, String(body.client_operation_id), body.author_device);
        return json(route, 201, operation);
      }
      if (entry.undone.length === 0 || entry.log.at(-1)?.type !== "history.revert") return error(route, 409, "nothing_to_redo");
      const target = entry.undone.pop()!;
      entry.effective.push(target);
      const operation = record(entry, "history.revert", { to_sequence: target }, String(body.client_operation_id), body.author_device);
      return json(route, 201, operation);
    }
    return error(route, 404, "not_found");
  });

  return {
    requests,
    store,
    appends: (projectId: string) =>
      requests.filter((call) => call.method === "POST" && call.path === `/api/v1/projects/${projectId}/operations`).map((call) => call.body!),
    stateOf: (projectId: string) => {
      const entry = store.get(projectId)!;
      return photoState(entry);
    },
    /** Appends operations to a project as if another device had sent them. */
    seed: (projectId: string, operations: { type: string; parameters: Record<string, unknown> }[]) => {
      const entry = store.get(projectId)!;
      for (const { type, parameters } of operations) {
        const before = entry.states.get(entry.effective.at(-1)!)!;
        const operation = record(entry, type, parameters, `seed-${entry.project.head_sequence + 1}`, null);
        entry.states.set(operation.sequence, apply(before, type, parameters));
        entry.effective.push(operation.sequence);
      }
    },
  };
}
