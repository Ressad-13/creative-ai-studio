// Unit tests for the video edit session (src/modules/video-studio/model/edit-session.ts)
// and the video additions of the projects service: optimistic operations with a
// local validity check, debounce and merging, client_operation_id, rebase on
// sequence_conflict (only when the operation still applies), errors, undo/redo,
// and the video-state request and error messages (fetch is mocked).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { createFakeFetch, jsonResponse, tokens } from "./support/fake-fetch.mjs";

const { VideoEditSession } = await import("../../src/modules/video-studio/model/edit-session.ts");
const t = await import("../../src/modules/video-studio/model/timeline.ts");
const ops = await import("../../src/modules/video-studio/model/operations.ts");
const { createApiClient, ApiError } = await import("../../src/services/api/client.ts");
const { SessionManager } = await import("../../src/services/auth/session-manager.ts");
const { createMemoryTokenStore } = await import("../../src/services/auth/token-storage.ts");
const { createProjectsService, projectPaths } = await import("../../src/services/projects/projects-api.ts");
const { describeProjectError } = await import("../../src/services/projects/errors.ts");

const PROJECT_ID = "0b5c3a52-6a4e-4d1c-9a43-3f2e8f1d7a10";
const MEDIA = "00000000-0000-4000-8000-000000000001";
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

function storedOperation(sequence, type, parameters, clientOperationId = `c-${sequence}`) {
  return {
    id: `op-${sequence}`,
    project_id: PROJECT_ID,
    sequence,
    type,
    parameters,
    client_operation_id: clientOperationId,
    author_device: "Web · Linux",
    created_at: "2026-12-07T10:00:00Z",
  };
}

function toVideoState(state, head) {
  return {
    schema_version: 1,
    project_id: PROJECT_ID,
    head_sequence: head,
    clips: state.clips.map((clip) => ({
      clip_id: clip.clipId,
      media_id: clip.mediaId,
      track: clip.track,
      start_ms: clip.startMs,
      in_ms: clip.inMs,
      out_ms: clip.outMs,
      duration_ms: clip.outMs === null ? null : clip.outMs - clip.inMs,
      end_ms: clip.outMs === null ? null : clip.startMs + clip.outMs - clip.inMs,
      gain_db: clip.gainDb,
      muted: clip.muted,
    })),
    duration_ms: t.timelineDuration(state, {}),
    applied_sequences: [],
    ignored_sequences: [],
  };
}

/** In-memory backend: base_sequence must be the head, the state is the replay, undo/redo as a stack. */
function fakeBackend() {
  const log = [];
  let head = 0;
  const states = new Map([[0, t.emptyTimeline()]]);
  const effective = [0];
  const undone = [];
  const calls = [];
  const hooks = {};
  const stateAt = () => states.get(effective.at(-1));
  return {
    calls,
    hooks,
    log,
    external(type, parameters) {
      head += 1;
      states.set(head, t.applyVideoOperation(stateAt(), { type, parameters }).state);
      effective.push(head);
      undone.length = 0;
      log.push(storedOperation(head, type, parameters, `external-${head}`));
    },
    async getVideoState() {
      calls.push(["state"]);
      return toVideoState(stateAt(), head);
    },
    async appendEdit(projectId, request) {
      calls.push(["append", request]);
      const hooked = await hooks.append?.(request);
      if (hooked) return hooked;
      if (request.baseSequence !== head) return { status: "sequence_conflict" };
      const result = t.applyVideoOperation(stateAt(), request);
      if (!result.applied) throw new ApiError("http", "clip_not_found", { status: 422, code: "clip_not_found" });
      head += 1;
      states.set(head, result.state);
      effective.push(head);
      undone.length = 0;
      const operation = storedOperation(head, request.type, request.parameters, request.clientOperationId);
      log.push(operation);
      return { status: "applied", operation, replayed: false };
    },
    async undo(projectId, baseSequence) {
      calls.push(["undo", baseSequence]);
      if (baseSequence !== head) return { status: "sequence_conflict" };
      if (effective.length <= 1) return { status: "nothing_to_undo" };
      undone.push(effective.pop());
      head += 1;
      states.set(head, stateAt());
      const operation = storedOperation(head, "history.revert", { to_sequence: effective.at(-1) });
      log.push(operation);
      return { status: "applied", operation };
    },
    async redo(projectId, baseSequence) {
      calls.push(["redo", baseSequence]);
      if (baseSequence !== head) return { status: "sequence_conflict" };
      if (undone.length === 0 || log.at(-1)?.type !== "history.revert") return { status: "nothing_to_redo" };
      const target = undone.pop();
      head += 1;
      states.set(head, states.get(target));
      effective.push(head);
      const operation = storedOperation(head, "history.revert", { to_sequence: target });
      log.push(operation);
      return { status: "applied", operation };
    },
    async listRecentOperations(projectId, { beforeSequence, count = 12 }) {
      calls.push(["history"]);
      return { items: log.filter((operation) => operation.sequence < beforeSequence).reverse().slice(0, count), earlierBefore: null };
    },
  };
}

function manualTimers() {
  const pending = new Map();
  let next = 0;
  return {
    setTimer: (callback) => {
      next += 1;
      pending.set(next, callback);
      return next;
    },
    clearTimer: (handle) => pending.delete(handle),
    runAll() {
      const callbacks = [...pending.values()];
      pending.clear();
      for (const callback of callbacks) callback();
    },
    get size() {
      return pending.size;
    },
  };
}

async function readySession(backend = fakeBackend()) {
  const timers = manualTimers();
  let ids = 0;
  const session = new VideoEditSession({ projectId: PROJECT_ID, backend, newId: () => `uuid-${++ids}`, ...timers });
  await session.load();
  return { session, backend, timers };
}

const appends = (backend) => backend.calls.filter(([kind]) => kind === "append").map(([, request]) => request);
const addA = (extra = {}) => ops.clipAdd({ clipId: A, mediaId: MEDIA, track: 0, startMs: 0, outMs: 2000, ...extra });

describe("video edit session", () => {
  it("loads the timeline and the short history", async () => {
    const { session, backend } = await readySession();
    const snapshot = session.getSnapshot();
    assert.equal(snapshot.status, "ready");
    assert.deepEqual(snapshot.timeline.clips, []);
    assert.equal(snapshot.history.canUndo, false);
    assert.deepEqual(backend.calls.map(([kind]) => kind), ["state", "history"]);
  });

  it("reports a load failure (not a video project)", async () => {
    const backend = fakeBackend();
    const failure = new ApiError("http", "x", { status: 409, code: "not_a_video_project" });
    backend.getVideoState = async () => {
      throw failure;
    };
    const session = new VideoEditSession({ projectId: PROJECT_ID, backend });
    await session.load();
    assert.equal(session.getSnapshot().status, "error");
    assert.match(describeProjectError(failure, "video_state").message, /Ce projet n'est pas un projet vidéo\. Ouvre-le depuis Projets/);
  });

  it("applies optimistically, sends after the debounce with base_sequence and a client_operation_id", async () => {
    const { session, backend, timers } = await readySession();
    assert.equal(session.apply(addA()), true);
    assert.equal(session.getSnapshot().timeline.clips.length, 1);
    assert.equal(session.getSnapshot().saving, true);
    assert.equal(appends(backend).length, 0);
    timers.runAll();
    await session.flush();
    const [request] = appends(backend);
    assert.deepEqual(request, { type: "video.clip_add", parameters: addA().parameters, baseSequence: 0, clientOperationId: "uuid-1" });
    const snapshot = session.getSnapshot();
    assert.equal(snapshot.headSequence, 1);
    assert.equal(snapshot.saving, false);
    assert.equal(snapshot.timeline.clips[0].clipId, A);
    assert.equal(snapshot.history.canUndo, true);
  });

  it("refuses locally an operation that would be ignored (unknown clip, reused id)", async () => {
    const { session, timers } = await readySession();
    assert.equal(session.apply(ops.clipMove(B, { startMs: 5 })), false);
    session.apply(addA());
    assert.equal(session.apply(addA()), false);
    assert.equal(session.apply(ops.clipSplit(A, 5000, B)), false, "outside the clip");
    assert.equal(session.getSnapshot().pending.length, 1);
    timers.runAll();
    await session.flush();
  });

  it("merges keyboard nudges of one clip not sent yet into one move", async () => {
    const { session, backend, timers } = await readySession();
    session.apply(addA(), { immediate: true });
    await session.flush();
    session.apply(ops.clipMove(A, { startMs: 100 }));
    session.apply(ops.clipMove(A, { startMs: 200 }));
    session.apply(ops.clipMove(A, { track: 1 }));
    assert.equal(session.getSnapshot().pending.length, 1);
    timers.runAll();
    await session.flush();
    const moves = appends(backend).filter((request) => request.type === "video.clip_move");
    assert.equal(moves.length, 1);
    assert.deepEqual(moves[0].parameters, { clip_id: A, start_ms: 200, track: 1 });
    assert.deepEqual([session.getSnapshot().timeline.clips[0].startMs, session.getSnapshot().timeline.clips[0].track], [200, 1]);
  });

  it("rebases once on a sequence_conflict when the operation still applies", async () => {
    const { session, backend } = await readySession();
    backend.external("video.clip_add", { clip_id: B, media_id: MEDIA, track: 1, start_ms: 0, in_ms: 0 });
    session.apply(addA(), { immediate: true });
    await session.flush();
    const sent = appends(backend);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].baseSequence, 1);
    assert.notEqual(sent[1].clientOperationId, sent[0].clientOperationId);
    assert.deepEqual(session.getSnapshot().notice, { kind: "conflict", rebased: true });
    assert.deepEqual(session.getSnapshot().timeline.clips.map((clip) => clip.clipId).sort(), [A, B]);
  });

  it("drops the edit on a conflict when its clip was removed elsewhere", async () => {
    const { session, backend } = await readySession();
    session.apply(addA(), { immediate: true });
    await session.flush();
    backend.external("video.clip_remove", { clip_id: A });
    session.apply(ops.clipMove(A, { startMs: 900 }), { immediate: true });
    await session.flush();
    assert.equal(appends(backend).length, 2);
    assert.deepEqual(session.getSnapshot().notice, { kind: "conflict", rebased: false });
    assert.deepEqual(session.getSnapshot().timeline.clips, []);
    assert.equal(session.getSnapshot().pending.length, 0);
  });

  it("drops the queue and reloads after a refused edit", async () => {
    const { session, backend } = await readySession();
    const failure = new ApiError("http", "x", { status: 422, code: "media_not_a_video" });
    backend.hooks.append = async () => {
      throw failure;
    };
    session.apply(addA(), { immediate: true });
    await session.flush();
    const snapshot = session.getSnapshot();
    assert.equal(snapshot.error.action, "edit");
    assert.equal(snapshot.error.error, failure);
    assert.deepEqual(snapshot.timeline.clips, []);
    assert.match(describeProjectError(failure, "video_edit").message, /pas une vidéo/);
  });

  it("undo sends the queue first, then undoes; redo restores", async () => {
    const { session, backend } = await readySession();
    session.apply(addA(), { immediate: true });
    await session.flush();
    session.apply(ops.clipSplit(A, 1000, B));
    await session.undo();
    assert.deepEqual(
      backend.calls.filter(([kind]) => kind === "append" || kind === "undo").map(([kind]) => kind),
      ["append", "append", "undo"],
    );
    assert.equal(session.getSnapshot().timeline.clips.length, 1);
    assert.equal(session.getSnapshot().notice.kind, "undone");
    assert.equal(session.getSnapshot().history.canRedo, true);
    await session.redo();
    assert.equal(session.getSnapshot().timeline.clips.length, 2);
    assert.equal(session.getSnapshot().notice.kind, "redone");
  });

  it("reports nothing to undo", async () => {
    const { session } = await readySession();
    await session.undo();
    assert.deepEqual(session.getSnapshot().notice, { kind: "nothing_to_undo" });
    assert.equal(session.getSnapshot().history.canUndo, false);
  });
});

describe("projects service: video state", () => {
  it("GETs video-state with the bearer token and parses it", async () => {
    const fake = createFakeFetch();
    const client = createApiClient({ baseUrl: "https://api.test.invalid", timeoutMs: 1000, fetch: fake.fetch });
    const manager = new SessionManager({ client, store: createMemoryTokenStore() });
    fake.on("POST", "/api/v1/auth/sessions", jsonResponse(201, tokens("1")));
    await manager.signIn("ada@example.com", "correct horse battery");
    const service = createProjectsService(manager);
    const body = {
      schema_version: 1,
      project_id: PROJECT_ID,
      head_sequence: 2,
      clips: [{ clip_id: A, media_id: MEDIA, track: 0, start_ms: 0, in_ms: 0, out_ms: null, duration_ms: null, end_ms: null, gain_db: 0, muted: false }],
      duration_ms: null,
      applied_sequences: [1, 2],
      ignored_sequences: [],
    };
    fake.on("GET", projectPaths.videoState(PROJECT_ID), jsonResponse(200, body));
    const state = await service.getVideoState(PROJECT_ID);
    // A state without the later optional fields gets their defaults.
    assert.deepEqual(state, {
      ...body,
      clips: [
        {
          ...body.clips[0],
          media_kind: null,
          transition_in: null,
          transition_out: null,
          effects: { brightness: 0, contrast: 0, saturation: 0, temperature: 0 },
          look: { name: null, size: 0, data: null, intensity: 100 },
          keyframes: { opacity: [], scale: [], x: [], y: [] },
        },
      ],
      tracks: [],
      texts: [],
    });
    const call = fake.calls.at(-1);
    assert.equal(new URL(call.url).pathname, `/api/v1/projects/${PROJECT_ID}/video-state`);
    assert.equal(call.headers.Authorization, "Bearer access-1");
  });

  it("describes the video error codes", () => {
    const error = (code) => new ApiError("http", code, { status: 422, code });
    assert.match(describeProjectError(error("time_outside_clip"), "video_edit").message, /dans le clip/);
    assert.match(describeProjectError(error("too_many_clips"), "video_edit").message, /500 clips/);
    assert.match(describeProjectError(error("media_not_found"), "video_edit").message, /vidéo n'est plus/);
    assert.match(describeProjectError(error("media_not_found"), "photo_edit").message, /image n'est plus/);
    assert.match(describeProjectError(error("time_outside_media"), "video_edit").message, /Ce point est en dehors de la vidéo\. Rien n'a été modifié\./);
  });
});
