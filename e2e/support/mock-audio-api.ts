import type { Page, Request, Route } from "@playwright/test";
import { backendUrl } from "./mock-accounts-api";

/**
 * Browser-level stand-in for the projects API used by the audio studio
 * (backend/app/api/routes/projects.py): projects, POST operations with
 * base_sequence (409 sequence_conflict), client_operation_id idempotency,
 * undo/redo (history.revert, nothing_to_undo, nothing_to_redo) and
 * GET audio-state replaying the effective audio operations with absolute
 * values (regions by client UUID, region_not_found for an unknown one).
 * Use it together with mockMediaApi(page, { fallbackOthers: true }),
 * registered after it.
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

export function audioProject(index: number, overrides: Partial<MockProject> = {}): MockProject {
  return {
    id: `0b5c3a52-6a4e-4d1c-9a43-${String(index).padStart(12, "0")}`,
    name: `Project ${index}`,
    kind: "audio",
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-02T10:00:00Z",
    version: 1,
    head_sequence: 0,
    deleted_at: null,
    ...overrides,
  };
}

interface Region {
  region_id: string;
  start_ms: number;
  end_ms: number;
  label: string | null;
}

interface EditState {
  source_media_id: string | null;
  gain_db: number;
  fade: { fade_in_ms: number; fade_out_ms: number };
  trim: { in_ms: number; out_ms: number | null };
  regions: Region[];
  tracks?: Record<string, unknown>[];
  clips?: Record<string, unknown>[];
  master?: { gain_db: number; limiter: Record<string, unknown> | null };
}

const neutral = (): EditState => ({
  tracks: [],
  clips: [],
  master: { gain_db: 0, limiter: null },
  source_media_id: null,
  gain_db: 0,
  fade: { fade_in_ms: 0, fade_out_ms: 0 },
  trim: { in_ms: 0, out_ms: null },
  regions: [],
});

function apply(state: EditState, type: string, parameters: Record<string, unknown>): EditState {
  const next: EditState = structuredClone(state);
  if (type === "audio.source") next.source_media_id = String(parameters.media_id);
  if (type === "audio.gain") next.gain_db = Number(parameters.gain_db);
  if (type === "audio.fade") Object.assign(next.fade, parameters);
  if (type === "audio.trim") next.trim = { in_ms: Number(parameters.in_ms), out_ms: (parameters.out_ms as number | null) ?? null };
  if (type === "audio.region_set") {
    const region: Region = {
      region_id: String(parameters.region_id),
      start_ms: Number(parameters.start_ms),
      end_ms: Number(parameters.end_ms),
      label: typeof parameters.label === "string" && parameters.label.trim() ? parameters.label.trim() : null,
    };
    next.regions = [...next.regions.filter((item) => item.region_id !== region.region_id), region].sort(
      (a, b) => a.start_ms - b.start_ms || a.region_id.localeCompare(b.region_id),
    );
  }
  if (type === "audio.region_remove") next.regions = next.regions.filter((item) => item.region_id !== parameters.region_id);
  applyMix(next, type, parameters);
  return next;
}

/** The multitrack part of the audio state (audio.track_*, clip_*, master), like the backend replay. */
function applyMix(next: EditState, type: string, p: Record<string, unknown>) {
  const tracks = (next.tracks ??= []);
  const clips = (next.clips ??= []);
  const noEffects = { eq: [], compressor: null, reverb: null };
  if (type === "audio.track_set") {
    const existing = tracks.find((track) => track.track_id === p.track_id);
    const track: Record<string, unknown> = { name: null, ...p, effects: existing?.effects ?? noEffects };
    next.tracks = [...tracks.filter((item) => item.track_id !== p.track_id), track].sort(
      (a, b) => Number(a.position) - Number(b.position) || String(a.track_id).localeCompare(String(b.track_id)),
    );
  }
  if (type === "audio.track_remove") {
    next.tracks = tracks.filter((track) => track.track_id !== p.track_id);
    next.clips = clips.filter((clip) => clip.track_id !== p.track_id);
  }
  if (type === "audio.clip_set" && tracks.some((track) => track.track_id === p.track_id)) {
    const clip: Record<string, unknown> = { gain_db: 0, fade_in_ms: 0, fade_out_ms: 0, ...p };
    next.clips = [...clips.filter((item) => item.clip_id !== p.clip_id), clip].sort(
      (a, b) => Number(a.start_ms) - Number(b.start_ms) || String(a.clip_id).localeCompare(String(b.clip_id)),
    );
  }
  if (type === "audio.clip_remove") next.clips = clips.filter((clip) => clip.clip_id !== p.clip_id);
  if (type === "audio.track_effects") {
    const { track_id: id, ...effects } = p;
    next.tracks = tracks.map((track) => (track.track_id === id ? { ...track, effects } : track));
  }
  if (type === "audio.master") next.master = { gain_db: Number(p.gain_db), limiter: (p.limiter as Record<string, unknown> | null) ?? null };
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

export interface AudioHooks {
  /** Return a reply to override POST .../operations (e.g. a scripted conflict). */
  append?: (body: Record<string, unknown>, index: number) => Reply | undefined;
  undo?: () => Reply | undefined;
}

const KNOWN = new Set([
  "audio.source",
  "audio.gain",
  "audio.fade",
  "audio.trim",
  "audio.region_set",
  "audio.region_remove",
  "audio.track_set",
  "audio.track_remove",
  "audio.clip_set",
  "audio.clip_remove",
  "audio.track_effects",
  "audio.master",
]);

export async function mockAudioApi(
  page: Page,
  { projects = [], hooks = {}, readyMedia = () => true }: { projects?: MockProject[]; hooks?: AudioHooks; readyMedia?: (id: string) => boolean } = {},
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

  const audioState = (entry: NonNullable<ReturnType<typeof store.get>>) => {
    const state = entry.states.get(entry.effective.at(-1)!)!;
    return {
      schema_version: 1,
      project_id: entry.project.id,
      head_sequence: entry.project.head_sequence,
      ...state,
      applied_sequences: entry.log.filter((operation) => operation.type.startsWith("audio.")).map((operation) => operation.sequence),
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
      const project = audioProject(900 + created, { name: String(body?.name), kind: body?.kind as MockProject["kind"] });
      add(project);
      return json(route, 201, project);
    }
    if (!(match = /^\/api\/v1\/projects\/([^/]+)(\/.*)?$/.exec(path))) return error(route, 404, "not_found");
    const entry = store.get(match[1]);
    if (!entry) return error(route, 404, "not_found");
    const rest = match[2] ?? "";

    if (rest === "" && method === "GET") return json(route, 200, entry.project);
    if (rest === "/audio-state" && method === "GET") {
      if (entry.project.kind !== "audio" && entry.project.kind !== "mixed") return error(route, 409, "not_an_audio_project");
      return json(route, 200, audioState(entry));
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
      if (type.startsWith("audio.") && !KNOWN.has(type)) return error(route, 422, "unknown_operation_type");
      if (type === "audio.source" && !readyMedia(String(parameters.media_id))) return error(route, 422, "media_not_ready");
      const before = entry.states.get(entry.effective.at(-1)!)!;
      if (type === "audio.region_remove" && !before.regions.some((region) => region.region_id === parameters.region_id)) {
        return error(route, 422, "region_not_found");
      }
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
      return audioState(entry);
    },
  };
}
