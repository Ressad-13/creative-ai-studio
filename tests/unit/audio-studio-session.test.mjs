// Unit tests for the audio edit session (src/modules/audio-studio/model/edit-session.ts)
// and the audio additions of the projects service: optimistic preview, commit
// with a debounce, merging per type and region, client UUID regions,
// sequence_conflict rebase, refusals, undo/redo, and the audio-state request
// and parser (fetch is mocked).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { createFakeFetch, errorResponse, jsonResponse, tokens } from "./support/fake-fetch.mjs";

const { AudioEditSession } = await import("../../src/modules/audio-studio/model/edit-session.ts");
const { applyAudioOperation } = await import("../../src/modules/audio-studio/model/operations.ts");
const { fromAudioState } = await import("../../src/modules/audio-studio/model/state.ts");
const { createApiClient, ApiError } = await import("../../src/services/api/client.ts");
const { SessionManager } = await import("../../src/services/auth/session-manager.ts");
const { createMemoryTokenStore } = await import("../../src/services/auth/token-storage.ts");
const { createProjectsService, projectPaths } = await import("../../src/services/projects/projects-api.ts");
const { describeProjectError } = await import("../../src/services/projects/errors.ts");
const { parseAudioState } = await import("../../src/services/projects/parsers.ts");

const PROJECT_ID = "0b5c3a52-6a4e-4d1c-9a43-3f2e8f1d7a10";
const MEDIA_ID = "00000000-0000-4000-8000-000000000001";
const R1 = "11111111-1111-4111-8111-111111111111";

function audioState(overrides = {}) {
  return {
    schema_version: 1,
    project_id: PROJECT_ID,
    head_sequence: 0,
    source_media_id: MEDIA_ID,
    gain_db: 0,
    fade: { fade_in_ms: 0, fade_out_ms: 0 },
    trim: { in_ms: 0, out_ms: null },
    regions: [],
    applied_sequences: [],
    ignored_sequences: [],
    ...overrides,
  };
}

function toBackendState(edit, head) {
  return audioState({
    head_sequence: head,
    source_media_id: edit.sourceMediaId,
    gain_db: edit.gainDb,
    fade: { fade_in_ms: edit.fade.inMs, fade_out_ms: edit.fade.outMs },
    trim: { in_ms: edit.trim.inMs, out_ms: edit.trim.outMs },
    regions: edit.regions.map((region) => ({ region_id: region.id, start_ms: region.startMs, end_ms: region.endMs, label: region.label })),
  });
}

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

/** In-memory backend following the API rules the session relies on (see the photo session tests). */
function fakeBackend(initial = audioState()) {
  const log = [];
  let head = initial.head_sequence;
  const states = new Map([[head, fromAudioState(initial)]]);
  const undone = [];
  const effective = [head];
  const calls = [];
  const hooks = {};
  const stateAt = () => states.get(effective.at(-1));
  const push = (type, parameters, clientId) => {
    head += 1;
    states.set(head, applyAudioOperation(stateAt(), { type, parameters }));
    effective.push(head);
    undone.length = 0;
    const operation = storedOperation(head, type, parameters, clientId);
    log.push(operation);
    return operation;
  };
  return {
    calls,
    hooks,
    external(type, parameters) {
      push(type, parameters, `external-${head + 1}`);
    },
    async getAudioState() {
      calls.push(["state"]);
      return toBackendState(stateAt(), head);
    },
    async appendEdit(projectId, request) {
      calls.push(["append", request]);
      const hooked = await hooks.append?.(request);
      if (hooked) return hooked;
      if (request.baseSequence !== head) return { status: "sequence_conflict" };
      if (request.type === "audio.region_remove" && !stateAt().regions.some((region) => region.id === request.parameters.region_id)) {
        throw new ApiError("http", "x", { status: 422, code: "region_not_found" });
      }
      return { status: "applied", operation: push(request.type, request.parameters, request.clientOperationId), replayed: false };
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
    async runAll() {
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
  const session = new AudioEditSession({ projectId: PROJECT_ID, backend, newId: () => `uuid-${++ids}`, ...timers });
  await session.load();
  return { session, backend, timers };
}

const appends = (backend) => backend.calls.filter(([kind]) => kind === "append").map(([, request]) => request);
const current = (session) => session.getSnapshot().state;

describe("audio edit session", () => {
  it("loads the backend audio state and the short history", async () => {
    const { session, backend } = await readySession(fakeBackend(audioState({ gain_db: -3 })));
    const snapshot = session.getSnapshot();
    assert.equal(snapshot.status, "ready");
    assert.equal(snapshot.state.gainDb, -3);
    assert.equal(snapshot.history.canUndo, false);
    assert.deepEqual(backend.calls.map(([kind]) => kind), ["state", "history"]);
  });

  it("reports not_an_audio_project with a clear message", async () => {
    const backend = fakeBackend();
    const failure = new ApiError("http", "x", { status: 409, code: "not_an_audio_project" });
    backend.getAudioState = async () => {
      throw failure;
    };
    const session = new AudioEditSession({ projectId: PROJECT_ID, backend });
    await session.load();
    assert.equal(session.getSnapshot().status, "error");
    assert.match(describeProjectError(failure, "audio_state").message, /Ce projet n'est pas un projet audio\. Ouvre-le depuis Projets/);
  });

  it("previews a gain locally and sends audio.gain with absolute values after the debounce", async () => {
    const { session, backend, timers } = await readySession();
    session.preview({ ...current(session), gainDb: -4.2 });
    assert.equal(session.getSnapshot().previewing, true);
    assert.equal(appends(backend).length, 0);
    session.preview({ ...current(session), gainDb: -6.04 });
    assert.deepEqual(session.commit(), [{ type: "audio.gain", parameters: { gain_db: -6 } }]);
    assert.equal(current(session).gainDb, -6, "optimistic state while saving");
    await timers.runAll();
    await session.flush();
    assert.deepEqual(appends(backend), [{ type: "audio.gain", parameters: { gain_db: -6 }, baseSequence: 0, clientOperationId: "uuid-1" }]);
    assert.equal(session.getSnapshot().confirmed.gain_db, -6);
    assert.equal(session.getSnapshot().history.canUndo, true);
  });

  it("merges edits of the same region and fades within the debounce", async () => {
    const { session, backend, timers } = await readySession();
    const region = { id: R1, startMs: 100, endMs: 500, label: null };
    session.commit({ ...current(session), regions: [region] });
    session.commit({ ...current(session), regions: [{ ...region, startMs: 200, endMs: 600 }] });
    session.commit({ ...current(session), regions: [{ ...region, startMs: 200, endMs: 600, label: "Intro" }] });
    session.commit({ ...current(session), fade: { inMs: 300, outMs: 0 } });
    session.commit({ ...current(session), fade: { inMs: 300, outMs: 900 } });
    assert.equal(session.getSnapshot().pending.length, 2);
    await timers.runAll();
    await session.flush();
    assert.deepEqual(
      appends(backend).map((request) => [request.type, request.parameters, request.baseSequence]),
      [
        ["audio.region_set", { region_id: R1, start_ms: 200, end_ms: 600, label: "Intro" }, 0],
        ["audio.fade", { fade_in_ms: 300, fade_out_ms: 900 }, 1],
      ],
    );
    assert.deepEqual(session.getSnapshot().confirmed.fade, { fade_in_ms: 300, fade_out_ms: 900 }, "one merged fade operation");
  });

  it("removes a region with audio.region_remove and trims with absolute values", async () => {
    const backend = fakeBackend(audioState({ regions: [{ region_id: R1, start_ms: 0, end_ms: 10, label: null }] }));
    const { session } = await readySession(backend);
    session.commit({ ...current(session), regions: [], trim: { inMs: 50, outMs: null } });
    await session.flush();
    assert.deepEqual(
      appends(backend).map((request) => [request.type, request.parameters]),
      [
        ["audio.trim", { in_ms: 50, out_ms: null }],
        ["audio.region_remove", { region_id: R1 }],
      ],
    );
    assert.deepEqual(session.getSnapshot().confirmed.regions, []);
  });

  it("rebases once on a sequence conflict (another device moved the head)", async () => {
    const { session, backend } = await readySession();
    backend.external("audio.fade", { fade_in_ms: 1000 });
    session.commit({ ...current(session), gainDb: 2 });
    await session.flush();
    const sent = appends(backend);
    assert.deepEqual(sent.map((request) => request.baseSequence), [0, 1]);
    assert.notEqual(sent[0].clientOperationId, sent[1].clientOperationId);
    assert.deepEqual(session.getSnapshot().notice, { kind: "conflict", rebased: true });
    assert.equal(session.getSnapshot().confirmed.gain_db, 2);
    assert.equal(session.getSnapshot().confirmed.fade.fade_in_ms, 1000, "the other device's edit is kept");
  });

  it("drops the queue and reloads when the server refuses an edit (region removed elsewhere)", async () => {
    const backend = fakeBackend(audioState({ regions: [{ region_id: R1, start_ms: 0, end_ms: 10, label: null }] }));
    const { session } = await readySession(backend);
    backend.external("audio.region_remove", { region_id: R1 });
    session.commit({ ...current(session), regions: [] });
    await session.flush();
    const snapshot = session.getSnapshot();
    assert.equal(snapshot.pending.length, 0);
    assert.equal(snapshot.error.action, "edit");
    assert.match(describeProjectError(snapshot.error.error, "audio_edit").message, /Cette région n'existe plus \(elle a peut-être été retirée sur/);
    assert.equal(snapshot.headSequence, 1, "reloaded from the backend");
  });

  it("undoes and redoes through the API, flushing queued edits first", async () => {
    const { session, backend } = await readySession();
    session.commit({ ...current(session), gainDb: 5 });
    await session.undo();
    assert.deepEqual(backend.calls.filter(([kind]) => kind === "append" || kind === "undo").map(([kind]) => kind), ["append", "undo"]);
    assert.equal(current(session).gainDb, 0);
    assert.equal(session.getSnapshot().notice.kind, "undone");
    assert.equal(session.getSnapshot().history.canRedo, true);
    await session.redo();
    assert.equal(current(session).gainDb, 5);
    await session.redo();
    assert.equal(session.getSnapshot().notice.kind, "nothing_to_redo");
    assert.equal(session.getSnapshot().history.canRedo, false);
  });
});

describe("projects service: audio state", () => {
  async function setup() {
    const fake = createFakeFetch();
    const client = createApiClient({ baseUrl: "https://api.test.invalid", timeoutMs: 1000, fetch: fake.fetch });
    const manager = new SessionManager({ client, store: createMemoryTokenStore() });
    fake.on("POST", "/api/v1/auth/sessions", jsonResponse(201, tokens("1")));
    await manager.signIn("ada@example.com", "correct horse battery");
    fake.calls.length = 0;
    return { fake, service: createProjectsService(manager, { authorDevice: "Web · Linux" }) };
  }

  it("reads and validates the audio state (unknown extra fields ignored)", async () => {
    const { fake, service } = await setup();
    const body = audioState({ head_sequence: 4, regions: [{ region_id: R1, start_ms: 1, end_ms: 2, label: null }], future_field: true });
    fake.on("GET", projectPaths.audioState(PROJECT_ID), jsonResponse(200, body));
    const state = await service.getAudioState(PROJECT_ID);
    assert.equal(state.head_sequence, 4);
    assert.equal(state.regions[0].region_id, R1);
    assert.equal("future_field" in state, false);
    assert.equal(fake.calls[0].url, `https://api.test.invalid/api/v1/projects/${PROJECT_ID}/audio-state`);
  });

  it("turns 409 not_an_audio_project into an ApiError", async () => {
    const { fake, service } = await setup();
    fake.on("GET", projectPaths.audioState(PROJECT_ID), errorResponse(409, "not_an_audio_project"));
    await assert.rejects(service.getAudioState(PROJECT_ID), (error) => error.code === "not_an_audio_project");
  });

  it("rejects malformed audio states", () => {
    assert.throws(() => parseAudioState({ ...audioState(), gain_db: "loud" }));
    assert.throws(() => parseAudioState({ ...audioState(), trim: { in_ms: -1, out_ms: null } }));
    assert.throws(() => parseAudioState({ ...audioState(), regions: [{ region_id: R1, start_ms: 0.5, end_ms: 2, label: null }] }));
    assert.throws(() => parseAudioState({ ...audioState(), fade: null }));
    assert.deepEqual(parseAudioState({ ...audioState(), trim: { in_ms: 0 } }).trim, { in_ms: 0, out_ms: null });
  });

  it("describes the audio refusals for audio actions only", () => {
    const tooMany = new ApiError("http", "x", { status: 422, code: "too_many_regions" });
    assert.match(describeProjectError(tooMany, "audio_edit").message, /Un projet audio contient au maximum 500 régions\. Retire d'ab/);
    const outside = new ApiError("http", "x", { status: 422, code: "time_outside_media" });
    assert.match(describeProjectError(outside, "audio_edit").message, /Ce moment est en dehors de l'enregistrement\. Rien n'a été mo/);
    const missing = new ApiError("http", "x", { status: 422, code: "media_not_found" });
    assert.match(describeProjectError(missing, "audio_edit").message, /enregistrement/);
    assert.match(describeProjectError(missing, "photo_edit").message, /image/);
  });
});
