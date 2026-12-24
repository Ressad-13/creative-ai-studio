import type { Page, Request, Route } from "@playwright/test";
import { backendUrl } from "./mock-accounts-api";
import { photoProject, type MockProject, type StoredOperation } from "./mock-photo-api";

/**
 * Browser-level stand-in for the projects API used by the video studio
 * (backend/app/api/routes/projects.py, services/projects_video.py): projects,
 * POST operations with base_sequence (409 sequence_conflict),
 * client_operation_id idempotency, the video.* checks before an append
 * (clip_not_found, clip_already_exists, media_not_a_video, time_outside_clip),
 * undo/redo (history.revert) and GET video-state replaying the effective
 * operations. Its replay is written independently of the client model.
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

export function videoProject(index: number, overrides: Partial<MockProject> = {}): MockProject {
  return photoProject(index, { kind: "video", ...overrides });
}

interface Clip {
  media_id: string;
  track: number;
  start_ms: number;
  in_ms: number;
  out_ms: number | null;
  gain_db: number;
  muted: boolean;
  transition_in?: unknown;
  transition_out?: unknown;
  effects?: Record<string, number>;
  look?: { name: string | null; size: number; data: string | null; intensity: number };
  keyframes?: Record<string, unknown[]>;
}

type Reply = { status: number; body?: unknown };

export interface VideoHooks {
  /** Return a reply to override POST .../operations (e.g. a scripted conflict). */
  append?: (body: Record<string, unknown>, index: number) => Reply | undefined;
}

const TYPES = new Set([
  "video.clip_add",
  "video.clip_trim",
  "video.clip_move",
  "video.clip_split",
  "video.clip_remove",
  "video.clip_volume",
  "video.track_set",
  "video.clip_transition",
  "video.clip_effects",
  "video.clip_look",
  "video.clip_keyframes",
  "video.text_add",
  "video.text_update",
  "video.text_remove",
  "video.subtitles_import",
]);

type Text = Record<string, unknown> & { kind: string; start_ms: number; duration_ms: number; text?: string };
const TEXT_DEFAULTS: Record<string, Record<string, unknown>> = {
  title: { x: 0.5, y: 0.5, size: 72, color: "#FFFFFF", background: null, align: "center", bold: true, italic: false },
  subtitle: { x: 0.5, y: 0.88, size: 44, color: "#FFFFFF", background: "#000000A6", align: "center", bold: false, italic: false },
};

/** Texts and track settings (the multitrack additions), replayed alongside the clips. */
function applyExtra(texts: Map<string, Text>, tracks: Map<number, Record<string, unknown>>, type: string, p: Record<string, unknown>): boolean {
  if (type === "video.track_set") {
    const { track, ...rest } = p;
    tracks.set(Number(track), { ...(tracks.get(Number(track)) ?? {}), ...rest });
    return true;
  }
  if (type === "video.subtitles_import") {
    if (p.replace) for (const [id, text] of [...texts]) if (text.kind === "subtitle") texts.delete(id);
    const items = p.items as Record<string, unknown>[];
    if (items.some((item) => texts.has(String(item.text_id)))) return false;
    for (const { text_id, ...item } of items) texts.set(String(text_id), { ...TEXT_DEFAULTS.subtitle, kind: "subtitle", ...item } as Text);
    return true;
  }
  const id = String(p.text_id);
  if (type === "video.text_add") {
    if (texts.has(id)) return false;
    const rest = Object.fromEntries(Object.entries(p).filter(([key]) => key !== "text_id"));
    const kind = String(p.kind ?? "title");
    texts.set(id, { ...TEXT_DEFAULTS[kind], kind, ...rest } as Text);
    return true;
  }
  const text = texts.get(id);
  if (!text) return false;
  if (type === "video.text_remove") texts.delete(id);
  else for (const [key, value] of Object.entries(p)) if (key !== "text_id") text[key] = value;
  return true;
}

function applyOperation(clips: Map<string, Clip>, type: string, p: Record<string, unknown>): boolean {
  const id = String(p.clip_id);
  if (type === "video.clip_add") {
    if (clips.has(id)) return false;
    clips.set(id, {
      media_id: String(p.media_id),
      track: Number(p.track),
      start_ms: Number(p.start_ms),
      in_ms: Number(p.in_ms ?? 0),
      out_ms: (p.out_ms as number | null | undefined) ?? null,
      gain_db: 0,
      muted: false,
    });
    return true;
  }
  const clip = clips.get(id);
  if (!clip) return false;
  if (type === "video.clip_split") {
    const at = Number(p.at_ms);
    if (clips.has(String(p.new_clip_id)) || !(clip.in_ms < at && (clip.out_ms === null || at < clip.out_ms))) return false;
    clips.set(String(p.new_clip_id), { ...clip, start_ms: clip.start_ms + (at - clip.in_ms), in_ms: at });
    clip.out_ms = at;
    return true;
  }
  if (type === "video.clip_remove") {
    clips.delete(id);
    return true;
  }
  if (type === "video.clip_transition") {
    clip[p.edge === "in" ? "transition_in" : "transition_out"] = p.kind === "none" ? null : { kind: p.kind, duration_ms: p.duration_ms };
    return true;
  }
  if (type === "video.clip_effects") {
    const grade = Object.fromEntries(Object.entries(p).filter(([key]) => key !== "clip_id"));
    clip.effects = { ...(clip.effects ?? {}), ...(grade as Record<string, number>) };
    return true;
  }
  if (type === "video.clip_look") {
    const look = { name: null, size: 0, data: null, intensity: 100, ...(clip.look ?? {}) } as NonNullable<Clip["look"]>;
    if (Object.hasOwn(p, "lut")) Object.assign(look, (p.lut as object | null) ?? { name: null, size: 0, data: null });
    if (typeof p.intensity === "number") look.intensity = p.intensity;
    clip.look = look;
    return true;
  }
  if (type === "video.clip_keyframes") {
    clip.keyframes = { ...(clip.keyframes ?? {}), [String(p.property)]: p.keyframes as unknown[] };
    return true;
  }
  for (const [key, value] of Object.entries(p)) if (key !== "clip_id") (clip as unknown as Record<string, unknown>)[key] = value;
  return true;
}

export async function mockVideoApi(
  page: Page,
  { projects = [], hooks = {}, videoMedia = () => true }: { projects?: MockProject[]; hooks?: VideoHooks; videoMedia?: (id: string) => boolean } = {},
) {
  const store = new Map<string, { project: MockProject; log: StoredOperation[]; effective: number[]; undone: number[] }>();
  const add = (project: MockProject) => store.set(project.id, { project: { ...project }, log: [], effective: [], undone: [] });
  projects.forEach(add);
  const requests: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  let appendIndex = 0;
  let created = 0;

  type Entry = NonNullable<ReturnType<typeof store.get>>;
  const json = (route: Route, status: number, body?: unknown) =>
    route.fulfill({ status, headers: cors, contentType: "application/json", body: body === undefined ? "" : JSON.stringify(body) });
  const error = (route: Route, status: number, code: string) => json(route, status, { error: { code, message: code } });

  /** Clips of the effective history (undone operations do not count). */
  const replay = (entry: Entry) => {
    const clips = new Map<string, Clip>();
    const texts = new Map<string, Text>();
    const tracks = new Map<number, Record<string, unknown>>();
    const applied: number[] = [];
    const ignored: number[] = [];
    for (const sequence of entry.effective) {
      const operation = entry.log.find((item) => item.sequence === sequence)!;
      const extra = operation.type === "video.track_set" || operation.type.startsWith("video.text_") || operation.type === "video.subtitles_import";
      if (!TYPES.has(operation.type)) ignored.push(sequence);
      else if (extra) (applyExtra(texts, tracks, operation.type, operation.parameters) ? applied : ignored).push(sequence);
      else (applyOperation(clips, operation.type, operation.parameters) ? applied : ignored).push(sequence);
    }
    return { clips, texts, tracks, applied, ignored };
  };

  const videoState = (entry: Entry) => {
    const { clips, texts, tracks, applied, ignored } = replay(entry);
    const items = [...clips.entries()]
      .map(([clip_id, clip]) => {
        const duration = clip.out_ms === null ? null : clip.out_ms - clip.in_ms;
        return { clip_id, ...clip, duration_ms: duration, end_ms: duration === null ? null : clip.start_ms + duration };
      })
      .sort((a, b) => a.track - b.track || a.start_ms - b.start_ms || a.clip_id.localeCompare(b.clip_id));
    const ends = items.map((item) => item.end_ms);
    return {
      schema_version: 1,
      project_id: entry.project.id,
      head_sequence: entry.project.head_sequence,
      clips: items,
      tracks: Array.from({ length: 16 }, (_, track) => ({ track, kind: track < 8 ? "video" : "audio", gain_db: 0, muted: false, hidden: false, ...(tracks.get(track) ?? {}) })),
      texts: [...texts.entries()]
        .map(([text_id, text]) => ({ text_id, ...text, end_ms: text.start_ms + text.duration_ms }))
        .sort((a, b) => a.start_ms - b.start_ms || a.text_id.localeCompare(b.text_id)),
      duration_ms: ends.includes(null)
        ? null
        : Math.max(0, ...(ends as number[]), ...[...texts.values()].map((text) => text.start_ms + text.duration_ms)),
      applied_sequences: applied,
      ignored_sequences: ignored,
    };
  };

  const record = (entry: Entry, type: string, parameters: Record<string, unknown>, clientId: string, device: unknown) => {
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

  /** The checks of check_video_operation (null when the operation applies). */
  const check = (entry: Entry, type: string, p: Record<string, unknown>): string | null => {
    if (!TYPES.has(type)) return "unknown_operation_type";
    const { clips } = replay(entry);
    if (type === "video.track_set") return null;
    if (type === "video.text_add" || type === "video.subtitles_import") return null;
    if (type === "video.text_update" || type === "video.text_remove") return replay(entry).texts.has(String(p.text_id)) ? null : "text_not_found";
    if (type === "video.clip_add") {
      if (clips.has(String(p.clip_id))) return "clip_already_exists";
      if (!videoMedia(String(p.media_id))) return "media_not_a_video";
      return null;
    }
    const clip = clips.get(String(p.clip_id));
    if (!clip) return "clip_not_found";
    if (type === "video.clip_split") {
      if (clips.has(String(p.new_clip_id))) return "clip_already_exists";
      const at = Number(p.at_ms);
      if (!(clip.in_ms < at && (clip.out_ms === null || at < clip.out_ms))) return "time_outside_clip";
    }
    return null;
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
      return json(route, 200, { items: [...store.values()].map((entry) => entry.project).filter((project) => !project.deleted_at), next_cursor: null });
    }
    if (path === "/api/v1/projects" && method === "POST") {
      created += 1;
      const project = videoProject(900 + created, { name: String(body?.name), kind: body?.kind as MockProject["kind"] });
      add(project);
      return json(route, 201, project);
    }
    if (!(match = /^\/api\/v1\/projects\/([^/]+)(\/.*)?$/.exec(path))) return error(route, 404, "not_found");
    const entry = store.get(match[1]);
    if (!entry) return error(route, 404, "not_found");
    const rest = match[2] ?? "";

    if (rest === "" && method === "GET") return json(route, 200, entry.project);
    if (rest === "/video-state" && method === "GET") {
      if (entry.project.kind !== "video" && entry.project.kind !== "mixed") return error(route, 409, "not_a_video_project");
      return json(route, 200, videoState(entry));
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
      const refused = check(entry, type, parameters);
      if (refused) return error(route, 422, refused);
      const operation = record(entry, type, parameters, String(body.client_operation_id), body.author_device);
      entry.effective.push(operation.sequence);
      entry.undone = [];
      return json(route, 201, operation);
    }
    if ((rest === "/operations/undo" || rest === "/operations/redo") && method === "POST" && body) {
      if (body.base_sequence !== entry.project.head_sequence) return error(route, 409, "sequence_conflict");
      if (rest.endsWith("undo")) {
        if (entry.effective.length === 0) return error(route, 409, "nothing_to_undo");
        entry.undone.push(entry.effective.pop()!);
        const operation = record(entry, "history.revert", { to_sequence: entry.effective.at(-1) ?? 0 }, String(body.client_operation_id), body.author_device);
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
    stateOf: (projectId: string) => videoState(store.get(projectId)!),
    /** Another device appends an operation (moves the head). */
    external: (projectId: string, type: string, parameters: Record<string, unknown>) => {
      const entry = store.get(projectId)!;
      const operation = record(entry, type, parameters, `external-${entry.project.head_sequence + 1}`, "Other device");
      entry.effective.push(operation.sequence);
      entry.undone = [];
    },
  };
}
