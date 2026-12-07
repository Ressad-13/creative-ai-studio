// In-memory stand-in for the media API (backend/app/api/routes/media.py and
// jobs.py), exposed as a fetch function, so the upload engine can be tested
// end to end without a network. It follows the backend rules that matter to
// the client: Content-Range start must equal the received size (409
// offset_mismatch), signed URLs can expire (403 invalid_signature),
// upload-status returns a fresh target, complete checks size and SHA-256.
// Failures are injected per test with `inject`.
import { createHash } from "node:crypto";

export const BASE = "https://api.test.invalid";

function json(status, body) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function error(status, code, extra = {}) {
  return json(status, { error: { code, message: code, ...extra } });
}

export function createFakeMediaServer({ chunkSize = 4, jobStatuses = ["queued", "running", "succeeded"] } = {}) {
  const media = new Map();
  const jobs = new Map();
  const calls = [];
  const injections = [];
  let signatureCounter = 0;
  const validSignatures = new Set();
  let now = Date.parse("2026-12-06T12:00:00Z");

  function target(id, ttlMs = 900_000) {
    signatureCounter += 1;
    const signature = `sig${signatureCounter}`;
    validSignatures.add(signature);
    return {
      url: `${BASE}/api/v1/media/${id}/content?expires=1&signature=${signature}`,
      method: "PUT",
      expires_at: new Date(now + ttlMs).toISOString(),
      chunk_size: chunkSize,
    };
  }

  function publicMedia(record) {
    const { bytes, ...rest } = record;
    return { ...rest, received_bytes: bytes.length };
  }

  function takeInjection(method, path) {
    const index = injections.findIndex((entry) => entry.method === method && path.endsWith(entry.pathSuffix));
    if (index === -1) return undefined;
    const [entry] = injections.splice(index, 1);
    return entry;
  }

  async function fetch(input, init = {}) {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const headers = init.headers ?? {};
    const call = { method, path: url.pathname, search: url.search, headers };
    calls.push(call);
    if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const injected = takeInjection(method, url.pathname);
    if (injected?.kind === "network") throw new TypeError("Failed to fetch");
    if (injected?.kind === "response") return injected.response();

    let match;
    if (method === "POST" && url.pathname === "/api/v1/media") {
      const body = JSON.parse(init.body);
      call.body = body;
      if (!body.content_type.startsWith("image/")) return error(415, "unsupported_media_type");
      if (body.size_bytes > 1000) return error(413, "file_too_large", { max_bytes: 1000 });
      const id = `00000000-0000-4000-8000-${String(media.size + 1).padStart(12, "0")}`;
      const record = {
        id,
        project_id: body.project_id ?? null,
        filename: body.filename,
        content_type: body.content_type,
        size_bytes: body.size_bytes,
        checksum_sha256: body.checksum_sha256,
        status: "pending_upload",
        bytes: new Uint8Array(0),
        width: null,
        height: null,
        duration_ms: null,
        thumbnail_available: false,
        created_at: new Date(now).toISOString(),
        updated_at: new Date(now).toISOString(),
        version: 1,
      };
      media.set(id, record);
      return json(201, { media: publicMedia(record), upload: target(id, injected?.ttlMs) });
    }
    if ((match = /^\/api\/v1\/media\/([^/]+)\/content$/.exec(url.pathname)) && method === "PUT") {
      const record = media.get(match[1]);
      if (!validSignatures.has(url.searchParams.get("signature"))) return error(403, "invalid_signature");
      if (!record) return error(404, "not_found");
      if (record.status !== "pending_upload") return error(409, "upload_closed");
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(headers["Content-Range"] ?? "");
      call.contentRange = headers["Content-Range"];
      if (!range) return error(400, "invalid_content_range");
      const start = Number(range[1]);
      if (start !== record.bytes.length) return error(409, "offset_mismatch", { received_bytes: record.bytes.length });
      const data = new Uint8Array(await init.body.arrayBuffer());
      if (injected?.kind === "partial-then-network") {
        // The server keeps what it received before the connection dropped.
        record.bytes = concat(record.bytes, data.subarray(0, injected.keep));
        throw new TypeError("Failed to fetch");
      }
      record.bytes = concat(record.bytes, data);
      return json(200, { received_bytes: record.bytes.length });
    }
    if ((match = /^\/api\/v1\/media\/([^/]+)\/upload-status$/.exec(url.pathname))) {
      const record = media.get(match[1]);
      if (!record) return error(404, "not_found");
      return json(200, {
        received_bytes: record.bytes.length,
        size_bytes: record.size_bytes,
        upload: record.status === "pending_upload" ? target(record.id) : null,
      });
    }
    if ((match = /^\/api\/v1\/media\/([^/]+)\/complete$/.exec(url.pathname)) && method === "POST") {
      const record = media.get(match[1]);
      if (!record) return error(404, "not_found");
      if (record.status !== "pending_upload") return error(409, "upload_closed");
      if (record.bytes.length !== record.size_bytes) return error(409, "upload_incomplete");
      const digest = createHash("sha256").update(record.bytes).digest("hex");
      if (digest !== record.checksum_sha256) {
        record.status = "failed";
        record.bytes = new Uint8Array(0);
        return error(422, "checksum_mismatch");
      }
      record.status = "processing";
      record.version += 1;
      const jobId = `job-${record.id}`;
      jobs.set(jobId, { mediaId: record.id, statuses: [...jobStatuses] });
      if (injected?.kind === "lost-answer") throw new TypeError("Failed to fetch");
      return json(202, { media: publicMedia(record), job_id: jobId });
    }
    if ((match = /^\/api\/v1\/jobs\/([^/]+)$/.exec(url.pathname))) {
      const job = jobs.get(match[1]);
      if (!job) return error(404, "not_found");
      const status = job.statuses.length > 1 ? job.statuses.shift() : job.statuses[0];
      const record = media.get(job.mediaId);
      if (record && status === "succeeded") {
        record.status = "ready";
        record.thumbnail_available = true;
      }
      if (record && status === "failed") record.status = "failed";
      return json(200, {
        id: match[1],
        type: "media.thumbnail",
        status,
        progress: status === "succeeded" ? 100 : 0,
        attempts: 1,
        max_attempts: 3,
        result: status === "succeeded" ? { thumbnail: "created" } : null,
        error: status === "failed" ? { code: "file_missing", message: "missing" } : null,
        created_at: new Date(now).toISOString(),
        updated_at: new Date(now).toISOString(),
      });
    }
    if ((match = /^\/api\/v1\/media\/([^/]+)$/.exec(url.pathname))) {
      const record = media.get(match[1]);
      if (!record) return error(404, "not_found");
      if (method === "DELETE") {
        media.delete(record.id);
        return new Response(null, { status: 204 });
      }
      return json(200, publicMedia(record));
    }
    return error(404, "not_found");
  }

  return {
    fetch,
    calls,
    media,
    /** Fails the next matching request: kind network | partial-then-network | lost-answer | response. */
    inject(method, pathSuffix, options) {
      injections.push({ method, pathSuffix, ...options });
    },
    expireSignatures() {
      validSignatures.clear();
    },
    advance(ms) {
      now += ms;
    },
    now: () => now,
    puts: () => calls.filter((call) => call.method === "PUT"),
  };
}

function concat(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}
