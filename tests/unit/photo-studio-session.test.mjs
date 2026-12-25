// Unit tests for the photo edit session (src/modules/photo-studio/model/edit-session.ts)
// and the photo additions of the projects service: optimistic preview, commit
// on release with a debounce, merging, client_operation_id, sequence_conflict
// rebase, errors, undo/redo outcomes, history availability, and the
// photo-state / append requests (fetch is mocked).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { createFakeFetch, errorResponse, jsonResponse, tokens } from "./support/fake-fetch.mjs";

const { PhotoEditSession } = await import("../../src/modules/photo-studio/model/edit-session.ts");
const { applyPhotoOperation } = await import("../../src/modules/photo-studio/model/operations.ts");
const { fromPhotoState } = await import("../../src/modules/photo-studio/model/state.ts");
const { createApiClient, ApiError } = await import("../../src/services/api/client.ts");
const { SessionManager } = await import("../../src/services/auth/session-manager.ts");
const { createMemoryTokenStore } = await import("../../src/services/auth/token-storage.ts");
const { createProjectsService, projectPaths } = await import("../../src/services/projects/projects-api.ts");
const { describeProjectError } = await import("../../src/services/projects/errors.ts");
const { parsePhotoState } = await import("../../src/services/projects/parsers.ts");

const PROJECT_ID = "0b5c3a52-6a4e-4d1c-9a43-3f2e8f1d7a10";
const MEDIA_ID = "00000000-0000-4000-8000-000000000001";

function photoState(overrides = {}) {
  return {
    schema_version: 1,
    project_id: PROJECT_ID,
    head_sequence: 0,
    source_media_id: MEDIA_ID,
    adjust: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temperature: 0, tint: 0, vibrance: 0, saturation: 0 },
    crop: { x: 0, y: 0, width: 1, height: 1, aspect_ratio: null },
    rotation: { quarter_turns: 0, angle: 0 },
    flip: { horizontal: false, vertical: false },
    curves: { rgb: [[0, 0], [255, 255]], red: [[0, 0], [255, 255]], green: [[0, 0], [255, 255]], blue: [[0, 0], [255, 255]] },
    levels: { black: 0, white: 255, gamma: 1, output_black: 0, output_white: 255 },
    hsl: Object.fromEntries(["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"].map((name) => [name, { hue: 0, saturation: 0, luminance: 0 }])),
    detail: { sharpness: 0, clarity: 0 },
    vignette: { amount: 0, midpoint: 50, feather: 50, roundness: 0 },
    applied_sequences: [],
    ignored_sequences: [],
    ...overrides,
  };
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

/**
 * In-memory backend following the API rules the session relies on: append
 * needs base_sequence == head (else sequence_conflict), the photo state is
 * the log replayed (undo/redo modelled as a stack), operations are listed
 * newest first.
 */
function fakeBackend(initial = photoState()) {
  const log = [];
  let base = fromPhotoState(initial);
  let head = initial.head_sequence;
  const states = new Map([[head, base]]);
  const undone = [];
  const effective = [head];
  const calls = [];
  const hooks = {};
  const stateAt = () => states.get(effective.at(-1));
  const backend = {
    calls,
    hooks,
    log,
    /** Another device appends an operation (moves the head). */
    external(type, parameters) {
      head += 1;
      const next = applyPhotoOperation(stateAt(), { type, parameters });
      states.set(head, next);
      effective.push(head);
      undone.length = 0;
      log.push(storedOperation(head, type, parameters, `external-${head}`));
    },
    async getPhotoState() {
      calls.push(["state"]);
      const current = stateAt();
      return photoState({
        head_sequence: head,
        source_media_id: current.sourceMediaId,
        adjust: { ...current.adjust },
        crop: { ...current.crop },
        rotation: { ...current.rotation },
        flip: { ...current.flip },
      });
    },
    async appendEdit(projectId, request) {
      calls.push(["append", request]);
      const hooked = await hooks.append?.(request);
      if (hooked) return hooked;
      if (request.baseSequence !== head) return { status: "sequence_conflict" };
      head += 1;
      states.set(head, applyPhotoOperation(stateAt(), request));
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
      const items = log.filter((operation) => operation.sequence < beforeSequence).reverse().slice(0, count);
      return { items, earlierBefore: null };
    },
  };
  return backend;
}

/** Manual timers: the debounce runs when the test says so. */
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

async function readySession(backend = fakeBackend(), options = {}) {
  const timers = manualTimers();
  let ids = 0;
  const session = new PhotoEditSession({ projectId: PROJECT_ID, backend, newId: () => `uuid-${++ids}`, ...timers, ...options });
  await session.load();
  return { session, backend, timers };
}

const appends = (backend) => backend.calls.filter(([kind]) => kind === "append").map(([, request]) => request);
const withAdjust = (session, adjust) => ({ ...session.getSnapshot().state, adjust: { ...session.getSnapshot().state.adjust, ...adjust } });

describe("photo edit session: loading and preview", () => {
  it("loads the backend state and the short history", async () => {
    const backend = fakeBackend(photoState({ head_sequence: 0 }));
    const { session } = await readySession(backend);
    const snapshot = session.getSnapshot();
    assert.equal(snapshot.status, "ready");
    assert.equal(snapshot.state.sourceMediaId, MEDIA_ID);
    assert.equal(snapshot.history.canUndo, false);
    assert.equal(snapshot.history.canRedo, false);
    assert.deepEqual(backend.calls.map(([kind]) => kind), ["state", "history"]);
  });

  it("reports a load failure (e.g. not a photo project)", async () => {
    const backend = fakeBackend();
    const failure = new ApiError("http", "x", { status: 409, code: "not_a_photo_project" });
    backend.getPhotoState = async () => {
      throw failure;
    };
    const session = new PhotoEditSession({ projectId: PROJECT_ID, backend });
    await session.load();
    assert.equal(session.getSnapshot().status, "error");
    assert.equal(session.getSnapshot().error.error, failure);
    assert.match(describeProjectError(failure, "photo_state").message, /Ce projet n'est pas un projet photo\. Ouvre-le depuis Projets/);
  });

  it("previews locally without sending anything, and can cancel the preview", async () => {
    const { session, backend, timers } = await readySession();
    session.preview(withAdjust(session, { exposure: 1.2 }));
    assert.equal(session.getSnapshot().state.adjust.exposure, 1.2);
    assert.equal(session.getSnapshot().previewing, true);
    assert.equal(appends(backend).length, 0);
    assert.equal(timers.size, 0);
    session.cancelPreview();
    assert.equal(session.getSnapshot().state.adjust.exposure, 0);
  });
});

describe("photo edit session: commit", () => {
  it("sends on commit after the debounce, with base_sequence = head and a client_operation_id", async () => {
    const { session, backend, timers } = await readySession();
    session.preview(withAdjust(session, { exposure: 0.5 }));
    const queued = session.commit();
    assert.deepEqual(queued, [{ type: "photo.adjust", parameters: { exposure: 0.5 } }]);
    assert.equal(session.getSnapshot().saving, true);
    assert.equal(session.getSnapshot().state.adjust.exposure, 0.5, "optimistic state while saving");
    assert.equal(appends(backend).length, 0, "nothing sent before the debounce");
    await timers.runAll();
    await session.flush();
    assert.deepEqual(appends(backend), [
      { type: "photo.adjust", parameters: { exposure: 0.5 }, baseSequence: 0, clientOperationId: "uuid-1" },
    ]);
    const snapshot = session.getSnapshot();
    assert.equal(snapshot.saving, false);
    assert.equal(snapshot.headSequence, 1);
    assert.equal(snapshot.confirmed.adjust.exposure, 0.5, "refreshed from the backend");
    assert.equal(snapshot.history.canUndo, true);
    assert.equal(snapshot.recent[0].type, "photo.adjust");
  });

  it("merges commits of one type made within the debounce into one operation", async () => {
    const { session, backend, timers } = await readySession();
    session.commit(withAdjust(session, { exposure: 0.5 }));
    session.commit(withAdjust(session, { contrast: 20 }));
    session.commit(withAdjust(session, { exposure: 0.8 }));
    assert.equal(session.getSnapshot().pending.length, 1);
    await timers.runAll();
    await session.flush();
    assert.deepEqual(appends(backend).map((request) => request.parameters), [{ exposure: 0.8, contrast: 20 }]);
  });

  it("sends several types in order, each based on the previous head", async () => {
    const { session, backend } = await readySession();
    const current = session.getSnapshot().state;
    session.commit({ ...current, rotation: { quarter_turns: 1, angle: 0 }, flip: { horizontal: true, vertical: false } });
    await session.flush();
    assert.deepEqual(
      appends(backend).map((request) => [request.type, request.baseSequence]),
      [["photo.rotate", 0], ["photo.flip", 1]],
    );
    assert.equal(session.getSnapshot().headSequence, 2);
  });

  it("does not send anything when the committed state is unchanged", async () => {
    const { session, backend, timers } = await readySession();
    assert.deepEqual(session.commit(session.getSnapshot().state), []);
    assert.equal(timers.size, 0);
    await session.flush();
    assert.equal(appends(backend).length, 0);
  });

  it("rebases once on sequence_conflict (another device moved the head) with a new client_operation_id", async () => {
    const { session, backend } = await readySession();
    backend.external("photo.adjust", { contrast: 40 });
    session.commit(withAdjust(session, { exposure: 1 }));
    await session.flush();
    const sent = appends(backend);
    assert.equal(sent.length, 2);
    assert.equal(sent[0].baseSequence, 0);
    assert.equal(sent[1].baseSequence, 1);
    assert.notEqual(sent[0].clientOperationId, sent[1].clientOperationId);
    const snapshot = session.getSnapshot();
    assert.deepEqual(snapshot.notice, { kind: "conflict", rebased: true });
    assert.equal(snapshot.state.adjust.contrast, 40, "the other device's edit is kept");
    assert.equal(snapshot.state.adjust.exposure, 1);
    assert.equal(snapshot.headSequence, 2);
  });

  it("drops the queue after a second conflict in a row", async () => {
    const { session, backend } = await readySession();
    backend.hooks.append = async () => ({ status: "sequence_conflict" });
    session.commit(withAdjust(session, { exposure: 1 }));
    await session.flush();
    assert.equal(appends(backend).length, 2);
    const snapshot = session.getSnapshot();
    assert.deepEqual(snapshot.notice, { kind: "conflict", rebased: false });
    assert.equal(snapshot.pending.length, 0);
    assert.equal(snapshot.state.adjust.exposure, 0, "back to the backend state");
  });

  it("drops the queue, keeps the backend state and reports an error the server refused", async () => {
    const { session, backend } = await readySession();
    const refused = new ApiError("http", "x", { status: 422, code: "media_not_ready" });
    backend.hooks.append = async () => {
      throw refused;
    };
    session.commit({ ...session.getSnapshot().state, sourceMediaId: "00000000-0000-4000-8000-000000000002" });
    session.commit(withAdjust(session, { exposure: 1 }));
    await session.flush();
    const snapshot = session.getSnapshot();
    assert.equal(snapshot.error.action, "edit");
    assert.equal(snapshot.error.error, refused);
    assert.equal(snapshot.pending.length, 0);
    assert.equal(snapshot.state.sourceMediaId, MEDIA_ID);
    assert.equal(snapshot.state.adjust.exposure, 0);
    assert.match(describeProjectError(refused, "photo_edit").message, /encore en traitement/);
  });

  it("sends the queue when disposed (page left)", async () => {
    const { session, backend, timers } = await readySession();
    session.commit(withAdjust(session, { exposure: 2 }));
    session.dispose();
    assert.equal(timers.size, 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(appends(backend).length, 1);
  });
});

describe("photo edit session: undo and redo", () => {
  it("sends queued edits first, then undoes and reloads the state; redo is available right after", async () => {
    const { session, backend } = await readySession();
    session.commit(withAdjust(session, { exposure: 1 }));
    await session.undo();
    assert.deepEqual(backend.calls.filter(([kind]) => kind === "append" || kind === "undo").map(([kind]) => kind), ["append", "undo"]);
    let snapshot = session.getSnapshot();
    assert.equal(snapshot.notice.kind, "undone");
    assert.equal(snapshot.state.adjust.exposure, 0);
    assert.equal(snapshot.history.canRedo, true);
    await session.redo();
    snapshot = session.getSnapshot();
    assert.equal(snapshot.notice.kind, "redone");
    assert.equal(snapshot.state.adjust.exposure, 1);
  });

  it("handles nothing_to_undo and nothing_to_redo by disabling the action until the head moves", async () => {
    const { session, backend } = await readySession(fakeBackend(photoState({ head_sequence: 0 })));
    await session.undo();
    let snapshot = session.getSnapshot();
    assert.deepEqual(snapshot.notice, { kind: "nothing_to_undo" });
    assert.equal(snapshot.history.canUndo, false);
    session.commit(withAdjust(session, { exposure: 1 }));
    await session.flush();
    assert.equal(session.getSnapshot().history.canUndo, true);
    assert.equal(session.getSnapshot().history.canRedo, false, "a regular edit at the head: nothing to redo");
    await session.redo();
    snapshot = session.getSnapshot();
    assert.deepEqual(snapshot.notice, { kind: "nothing_to_redo" });
    assert.equal(backend.calls.filter(([kind]) => kind === "redo").length, 1);
  });

  it("reloads after an undo conflict", async () => {
    const { session, backend } = await readySession();
    session.commit(withAdjust(session, { exposure: 1 }));
    await session.flush();
    backend.external("photo.adjust", { saturation: 30 });
    await session.undo();
    const snapshot = session.getSnapshot();
    assert.deepEqual(snapshot.notice, { kind: "conflict", rebased: false });
    assert.equal(snapshot.state.adjust.saturation, 30);
    assert.equal(snapshot.headSequence, 2);
  });

  it("reports an undo failure and stays usable", async () => {
    const { session, backend } = await readySession();
    backend.undo = async () => {
      throw new ApiError("network", "offline");
    };
    session.commit(withAdjust(session, { exposure: 1 }));
    await session.flush();
    await session.undo();
    const snapshot = session.getSnapshot();
    assert.equal(snapshot.error.action, "undo");
    assert.equal(snapshot.history.busy, null);
    assert.equal(snapshot.history.canUndo, true);
  });
});

describe("projects service: photo state and edits", () => {
  async function setup() {
    const fake = createFakeFetch();
    const client = createApiClient({ baseUrl: "https://api.test.invalid", timeoutMs: 1000, fetch: fake.fetch });
    const manager = new SessionManager({ client, store: createMemoryTokenStore() });
    fake.on("POST", "/api/v1/auth/sessions", jsonResponse(201, tokens("1")));
    await manager.signIn("ada@example.com", "correct horse battery");
    fake.calls.length = 0;
    let ids = 0;
    const service = createProjectsService(manager, { newId: () => `uuid-${++ids}`, authorDevice: "Web · Linux" });
    return { fake, service };
  }

  it("reads and validates the photo state", async () => {
    const { fake, service } = await setup();
    fake.on("GET", projectPaths.photoState(PROJECT_ID), jsonResponse(200, { ...photoState({ head_sequence: 3 }), future_field: 1 }));
    const state = await service.getPhotoState(PROJECT_ID);
    assert.equal(state.head_sequence, 3);
    assert.equal("future_field" in state, false);
    assert.equal(fake.calls[0].headers.Authorization, "Bearer access-1");
    assert.throws(() => parsePhotoState({ ...photoState(), adjust: { exposure: 0 } }), /photo state/);
    assert.throws(() => parsePhotoState({ ...photoState(), flip: { horizontal: "no", vertical: false } }), /photo state/);
  });

  it("maps not_a_photo_project to a clear message", async () => {
    const { fake, service } = await setup();
    fake.on("GET", projectPaths.photoState(PROJECT_ID), errorResponse(409, "not_a_photo_project"));
    await assert.rejects(service.getPhotoState(PROJECT_ID), (error) => {
      assert.match(describeProjectError(error, "photo_state").message, /Ce projet n'est pas un projet photo\. Ouvre-le depuis Projets/);
      return true;
    });
  });

  it("appends an edit with base_sequence, the given client_operation_id and author_device", async () => {
    const { fake, service } = await setup();
    fake.on("POST", projectPaths.operations(PROJECT_ID), jsonResponse(201, storedOperation(4, "photo.adjust", { exposure: 1 }, "edit-1")));
    const outcome = await service.appendEdit(PROJECT_ID, { type: "photo.adjust", parameters: { exposure: 1 }, baseSequence: 3, clientOperationId: "edit-1" });
    assert.equal(outcome.status, "applied");
    assert.equal(outcome.replayed, false);
    assert.deepEqual(fake.calls[0].body, {
      type: "photo.adjust",
      parameters: { exposure: 1 },
      base_sequence: 3,
      client_operation_id: "edit-1",
      author_device: "Web · Linux",
    });
  });

  it("resends once with the same client_operation_id after a network failure (answered idempotently)", async () => {
    const { fake, service } = await setup();
    fake.on("POST", projectPaths.operations(PROJECT_ID), () => {
      throw new TypeError("Failed to fetch");
    });
    fake.on("POST", projectPaths.operations(PROJECT_ID), jsonResponse(200, storedOperation(4, "photo.flip", { horizontal: true }, "uuid-1")));
    const outcome = await service.appendEdit(PROJECT_ID, { type: "photo.flip", parameters: { horizontal: true }, baseSequence: 3 });
    assert.equal(outcome.status, "applied");
    assert.equal(outcome.replayed, true);
    assert.equal(fake.calls.length, 2);
    assert.equal(fake.calls[0].body.client_operation_id, "uuid-1");
    assert.equal(fake.calls[1].body.client_operation_id, "uuid-1");
  });

  it("returns sequence_conflict as a value and throws other refusals", async () => {
    const { fake, service } = await setup();
    fake.on("POST", projectPaths.operations(PROJECT_ID), errorResponse(409, "sequence_conflict"));
    fake.on("POST", projectPaths.operations(PROJECT_ID), errorResponse(422, "invalid_operation_parameters"));
    assert.deepEqual(await service.appendEdit(PROJECT_ID, { type: "photo.adjust", parameters: { exposure: 1 }, baseSequence: 0 }), {
      status: "sequence_conflict",
    });
    await assert.rejects(service.appendEdit(PROJECT_ID, { type: "photo.adjust", parameters: { exposure: 1 }, baseSequence: 0 }), (error) => {
      assert.equal(describeProjectError(error, "photo_edit").code, "invalid_operation_parameters");
      return true;
    });
  });
});
