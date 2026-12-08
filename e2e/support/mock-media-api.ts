import type { Page, Request, Route } from "@playwright/test";
import { backendUrl, tokenBody, withStoredSession } from "./mock-accounts-api";

/**
 * Browser-level stand-in for the media API (backend/app/api/routes/media.py,
 * jobs.py) used by the media library e2e tests that check UI states. It keeps
 * the media in memory and follows the rules the client relies on: Content-Range
 * start equal to the received size (409 offset_mismatch otherwise), signed URLs,
 * upload-status with a fresh target, complete -> thumbnail job -> ready.
 * Failures are scripted per test with `hooks`. The live test
 * (e2e/media-live.spec.ts) runs the same screens against the real backend.
 */
const frontendOrigin = `http://localhost:${process.env.E2E_FRONTEND_PORT ?? "3000"}`;
const cors = {
  "Access-Control-Allow-Origin": frontendOrigin,
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Content-Range, If-Match",
  "Access-Control-Expose-Headers": "ETag, Location, Retry-After",
};

/** A real 1x1 PNG (used as the thumbnail image of the mock). */
export const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

export interface MockMedia {
  id: string;
  project_id: string | null;
  filename: string;
  content_type: string;
  size_bytes: number;
  checksum_sha256: string;
  status: "pending_upload" | "processing" | "ready" | "failed";
  received_bytes: number;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  thumbnail_available: boolean;
  created_at: string;
  updated_at: string;
  version: number;
}

export function mediaItem(index: number, overrides: Partial<MockMedia> = {}): MockMedia {
  const created = new Date(Date.UTC(2026, 11, 6, 12, 0, 0) - index * 60_000).toISOString();
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    project_id: null,
    filename: `photo-${index}.png`,
    content_type: "image/png",
    size_bytes: 2048 + index,
    checksum_sha256: "a".repeat(64),
    status: "ready",
    received_bytes: 2048 + index,
    width: 640,
    height: 480,
    duration_ms: null,
    thumbnail_available: true,
    created_at: created,
    updated_at: created,
    version: 2,
    ...overrides,
  };
}

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | "abort";

export interface MediaHooks {
  /** Called for every PUT chunk; return a reply to override, a promise to delay, or undefined. */
  put?: (request: Request, index: number) => Reply | Promise<Reply | undefined> | undefined;
  complete?: (request: Request) => Reply | undefined;
  /** Job statuses returned in order (the last repeats). */
  jobStatuses?: string[];
}

export interface MockMediaOptions {
  items?: MockMedia[];
  pageSize?: number;
  chunkSize?: number;
  signedIn?: boolean;
  hooks?: MediaHooks;
  /** Apply ?status= on GET /api/v1/media (default true); false mimics a backend without the filter. */
  honorStatusFilter?: boolean;
  /** Let requests outside /media, /jobs and /auth fall through to routes registered before (e.g. projects mocks). */
  fallbackOthers?: boolean;
  /** Bytes served for a media's original file (default: a 1x1 PNG). */
  fileBody?: (item: MockMedia) => Buffer;
  /** Overrides GET /api/v1/media (e.g. errors or 429); undefined lets the mock answer. */
  list?: (request: Request, url: URL) => Reply | undefined;
}

export interface RecordedMediaCall {
  method: string;
  path: string;
  search: string;
  headers: Record<string, string>;
}

let idCounter = 1000;

/** The server's sort orders (ties by id in the same direction); the mock's cursor stays an offset. */
function sorted(items: MockMedia[], sort: string): MockMedia[] {
  const key = (item: MockMedia): string | number =>
    sort.startsWith("name") ? item.filename.toLowerCase() : sort.startsWith("size") ? item.size_bytes : item.created_at;
  const direction = sort.endsWith("asc") ? 1 : -1;
  return [...items].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    const compared = x < y ? -1 : x > y ? 1 : a.id.localeCompare(b.id);
    return compared * direction;
  });
}

export async function mockMediaApi(page: Page, options: MockMediaOptions = {}) {
  const { pageSize = 24, chunkSize = 8 * 1024 * 1024, signedIn = true, hooks = {}, honorStatusFilter = true, fallbackOthers = false } = options;
  const media = new Map<string, MockMedia>((options.items ?? []).map((item) => [item.id, { ...item }]));
  const order = () => [...media.values()].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  const calls: RecordedMediaCall[] = [];
  const jobs = new Map<string, { mediaId: string; statuses: string[] }>();
  let putIndex = 0;

  if (signedIn) await withStoredSession(page);

  const json = (route: Route, status: number, body?: unknown, headers: Record<string, string> = {}) =>
    route.fulfill({
      status,
      headers: { ...cors, ...headers },
      contentType: "application/json",
      body: body === undefined ? "" : JSON.stringify(body),
    });
  const error = (route: Route, status: number, code: string) => json(route, status, { error: { code, message: code } });
  const send = (route: Route, reply: Reply) =>
    reply === "abort" ? route.abort("connectionreset") : json(route, reply.status, reply.body, reply.headers);

  const target = (id: string) => ({
    url: `${backendUrl}/api/v1/media/${id}/content?expires=9999999999&signature=sig`,
    method: "PUT",
    expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    chunk_size: chunkSize,
  });

  await page.route(`${backendUrl}/api/v1/**`, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (fallbackOthers && !/^\/api\/v1\/(media|jobs|auth)(\/|$)/.test(path)) return route.fallback();
    calls.push({ method, path, search: url.search, headers: request.headers() });
    let match: RegExpExecArray | null;

    if (method === "POST" && path === "/api/v1/auth/refresh") {
      return signedIn ? json(route, 200, tokenBody(String(Date.now()))) : error(route, 401, "invalid_refresh_token");
    }
    if (method === "DELETE" && path === "/api/v1/auth/sessions/current") return json(route, 204);

    if (method === "POST" && path === "/api/v1/media") {
      const body = request.postDataJSON();
      if (!body.content_type.startsWith("image/") && !body.content_type.startsWith("video/") && !body.content_type.startsWith("audio/")) {
        return error(route, 415, "unsupported_media_type");
      }
      idCounter += 1;
      const now = new Date().toISOString();
      const item: MockMedia = {
        ...mediaItem(idCounter),
        id: `00000000-0000-4000-9000-${String(idCounter).padStart(12, "0")}`,
        project_id: body.project_id ?? null,
        filename: body.filename,
        content_type: body.content_type,
        size_bytes: body.size_bytes,
        checksum_sha256: body.checksum_sha256,
        status: "pending_upload",
        received_bytes: 0,
        width: null,
        height: null,
        thumbnail_available: false,
        created_at: now,
        updated_at: now,
        version: 1,
      };
      media.set(item.id, item);
      return json(route, 201, { media: item, upload: target(item.id) });
    }
    if ((match = /^\/api\/v1\/media\/([^/]+)\/content$/.exec(path)) && method === "PUT") {
      const item = media.get(match[1]);
      if (!item) return error(route, 404, "not_found");
      const index = putIndex++;
      const override = await hooks.put?.(request, index);
      if (override) return send(route, override);
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(request.headers()["content-range"] ?? "");
      if (!range) return error(route, 400, "invalid_content_range");
      if (Number(range[1]) !== item.received_bytes) {
        return json(route, 409, { error: { code: "offset_mismatch", message: "x", received_bytes: item.received_bytes } });
      }
      item.received_bytes = Number(range[2]) + 1;
      return json(route, 200, { received_bytes: item.received_bytes });
    }
    if ((match = /^\/api\/v1\/media\/([^/]+)\/upload-status$/.exec(path))) {
      const item = media.get(match[1]);
      if (!item) return error(route, 404, "not_found");
      return json(route, 200, {
        received_bytes: item.received_bytes,
        size_bytes: item.size_bytes,
        upload: item.status === "pending_upload" ? target(item.id) : null,
      });
    }
    if ((match = /^\/api\/v1\/media\/([^/]+)\/complete$/.exec(path)) && method === "POST") {
      const item = media.get(match[1]);
      if (!item) return error(route, 404, "not_found");
      const override = hooks.complete?.(request);
      if (override) return send(route, override);
      if (item.received_bytes !== item.size_bytes) return error(route, 409, "upload_incomplete");
      item.status = "processing";
      item.version += 1;
      const jobId = `job-${item.id}`;
      jobs.set(jobId, { mediaId: item.id, statuses: [...(hooks.jobStatuses ?? ["running", "succeeded"])] });
      return json(route, 202, { media: item, job_id: jobId });
    }
    if ((match = /^\/api\/v1\/jobs\/([^/]+)$/.exec(path))) {
      const job = jobs.get(match[1]);
      if (!job) return error(route, 404, "not_found");
      const status = job.statuses.length > 1 ? job.statuses.shift()! : job.statuses[0];
      const item = media.get(job.mediaId);
      if (item && status === "succeeded") {
        Object.assign(item, { status: "ready", thumbnail_available: true, width: 1, height: 1, version: item.version + 1 });
      }
      if (item && status === "failed") Object.assign(item, { status: "failed", version: item.version + 1 });
      const now = new Date().toISOString();
      return json(route, 200, {
        id: match[1],
        type: "media.thumbnail",
        status,
        progress: status === "succeeded" ? 100 : 40,
        attempts: 1,
        max_attempts: 3,
        result: null,
        error: status === "failed" ? { code: "file_missing", message: "missing" } : null,
        created_at: now,
        updated_at: now,
      });
    }
    if ((match = /^\/api\/v1\/media\/([^/]+)\/thumbnail$/.exec(path))) {
      const item = media.get(match[1]);
      if (!item || !item.thumbnail_available) return error(route, 404, "thumbnail_not_ready");
      return json(route, 200, { url: `${backendUrl}/api/v1/media/${item.id}/thumbnail/file?signature=t`, expires_at: "2030-01-01T00:00:00Z" });
    }
    if ((match = /^\/api\/v1\/media\/([^/]+)\/thumbnail\/file$/.exec(path))) {
      return route.fulfill({ status: 200, headers: cors, contentType: "image/png", body: PIXEL_PNG });
    }
    if ((match = /^\/api\/v1\/media\/([^/]+)\/download$/.exec(path))) {
      const item = media.get(match[1]);
      if (!item) return error(route, 404, "not_found");
      if (item.status !== "ready" && item.status !== "processing") return error(route, 409, "media_not_ready");
      return json(route, 200, { url: `${backendUrl}/api/v1/media/${item.id}/file?signature=f`, expires_at: "2030-01-01T00:00:00Z" });
    }
    if ((match = /^\/api\/v1\/media\/([^/]+)\/file$/.exec(path))) {
      const item = media.get(match[1]);
      return route.fulfill({
        status: 200,
        // CORS like the real backend, so the photo studio can fetch() and decode the original.
        headers: { ...cors, "Content-Disposition": `attachment; filename="${item?.filename ?? "file"}"` },
        contentType: item?.content_type ?? "application/octet-stream",
        body: item && options.fileBody ? options.fileBody(item) : PIXEL_PNG,
      });
    }
    if ((match = /^\/api\/v1\/media\/([^/]+)$/.exec(path))) {
      const item = media.get(match[1]);
      if (!item) return error(route, 404, "not_found");
      if (method === "DELETE") {
        const ifMatch = request.headers()["if-match"];
        if (ifMatch && ifMatch !== String(item.version)) return error(route, 409, "version_conflict");
        media.delete(item.id);
        return json(route, 204);
      }
      return json(route, 200, item);
    }
    if (method === "GET" && path === "/api/v1/media") {
      const override = options.list?.(request, url);
      if (override) return send(route, override);
      const projectId = url.searchParams.get("project_id");
      const status = honorStatusFilter ? url.searchParams.get("status") : null;
      const limit = Number(url.searchParams.get("limit") ?? pageSize);
      const cursor = url.searchParams.get("cursor");
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const kind = url.searchParams.get("kind");
      const sort = url.searchParams.get("sort") ?? "created_desc";
      const all = sorted(order(), sort).filter(
        (item) =>
          (!projectId || item.project_id === projectId) &&
          (!status || item.status === status) &&
          (!q || item.filename.toLowerCase().includes(q)) &&
          (!kind || item.content_type.startsWith(`${kind}/`)),
      );
      const start = cursor ? Number(cursor) : 0;
      const items = all.slice(start, start + Math.min(limit, pageSize));
      const next = start + items.length < all.length ? String(start + items.length) : null;
      return json(route, 200, { items, next_cursor: next });
    }
    return error(route, 404, "not_found");
  });

  return {
    calls,
    media,
    callsTo: (method: string, pattern: RegExp) => calls.filter((call) => call.method === method && pattern.test(call.path)),
  };
}
