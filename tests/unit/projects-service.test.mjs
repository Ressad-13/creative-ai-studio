// Unit tests for src/services/projects: requests (paths, query, If-Match,
// bodies, bearer token), response validation, cursor pagination, the
// history window, undo/redo/version-restore conflict handling and the
// user-facing error mapping (fetch is mocked).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { createFakeFetch, errorResponse, jsonResponse, tokens } from "./support/fake-fetch.mjs";

const { ApiError, createApiClient } = await import("../../src/services/api/client.ts");
const { SessionManager } = await import("../../src/services/auth/session-manager.ts");
const { createMemoryTokenStore } = await import("../../src/services/auth/token-storage.ts");
const { createProjectsService, operationWindow, projectPaths } = await import(
  "../../src/services/projects/projects-api.ts"
);
const { describeProjectError } = await import("../../src/services/projects/errors.ts");
const { parseProject, parseOperationPage } = await import("../../src/services/projects/parsers.ts");
const { describeWebDevice } = await import("../../src/services/projects/device.ts");
const { validateProjectName, describeOperation } = await import("../../src/modules/projects/format.ts");

const PROJECT_ID = "0b5c3a52-6a4e-4d1c-9a43-3f2e8f1d7a10";

function project(overrides = {}) {
  return {
    id: PROJECT_ID,
    name: "Holiday",
    kind: "photo",
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-02T10:00:00Z",
    version: 3,
    head_sequence: 4,
    deleted_at: null,
    ...overrides,
  };
}

function operation(sequence, overrides = {}) {
  return {
    id: `op-${sequence}`,
    project_id: PROJECT_ID,
    sequence,
    type: "photo.adjust_exposure",
    parameters: { ev: 0.5 },
    client_operation_id: `client-${sequence}`,
    author_device: "Web · Linux",
    created_at: "2026-12-02T10:00:00Z",
    ...overrides,
  };
}

function version(overrides = {}) {
  return {
    id: "v-1",
    project_id: PROJECT_ID,
    name: "First draft",
    sequence: 4,
    created_at: "2026-12-02T11:00:00Z",
    ...overrides,
  };
}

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

const query = (call) => Object.fromEntries(new URL(call.url).searchParams);

describe("projects service: projects", () => {
  it("lists active projects with the bearer token and a page size", async () => {
    const { fake, service } = await setup();
    fake.on("GET", "/api/v1/projects", jsonResponse(200, { items: [project()], next_cursor: "c1" }));
    const page = await service.listProjects();
    assert.equal(page.items[0].name, "Holiday");
    assert.equal(page.next_cursor, "c1");
    assert.deepEqual(query(fake.calls[0]), { limit: "20" });
    assert.equal(fake.calls[0].headers.Authorization, "Bearer access-1");
  });

  it("follows the cursor and asks only for the trash in the trash view", async () => {
    const { fake, service } = await setup();
    fake.on("GET", "/api/v1/projects", jsonResponse(200, { items: [], next_cursor: null }));
    const page = await service.listProjects({ view: "trash", cursor: "abc/+=", limit: 500 });
    assert.deepEqual(page, { items: [], next_cursor: null });
    assert.deepEqual(query(fake.calls[0]), { limit: "200", cursor: "abc/+=", only_deleted: "true" });
  });

  it("rejects a malformed page as an invalid response", async () => {
    const { fake, service } = await setup();
    fake.on("GET", "/api/v1/projects", jsonResponse(200, { items: [{ id: "x" }], next_cursor: null }));
    await assert.rejects(service.listProjects(), (error) => error instanceof ApiError && error.kind === "invalid_response");
  });

  it("creates a project with a trimmed name", async () => {
    const { fake, service } = await setup();
    fake.on("POST", "/api/v1/projects", jsonResponse(201, project({ version: 1, head_sequence: 0 })));
    const created = await service.createProject({ name: "  Holiday  ", kind: "photo" });
    assert.equal(created.id, PROJECT_ID);
    assert.deepEqual(fake.calls[0].body, { name: "Holiday", kind: "photo" });
  });

  it("renames with If-Match carrying the known version", async () => {
    const { fake, service } = await setup();
    fake.on("PATCH", projectPaths.project(PROJECT_ID), jsonResponse(200, project({ name: "Summer", version: 4 })));
    const renamed = await service.renameProject(PROJECT_ID, " Summer ", 3);
    assert.equal(renamed.version, 4);
    assert.equal(fake.calls[0].headers["If-Match"], '"3"');
    assert.deepEqual(fake.calls[0].body, { name: "Summer" });
  });

  it("surfaces version_conflict as an ApiError with its code", async () => {
    const { fake, service } = await setup();
    fake.on("PATCH", projectPaths.project(PROJECT_ID), errorResponse(409, "version_conflict", "Outdated."));
    await assert.rejects(service.renameProject(PROJECT_ID, "Summer", 2), (error) => {
      assert.equal(error.code, "version_conflict");
      assert.equal(describeProjectError(error, "rename").code, "version_conflict");
      return true;
    });
  });

  it("duplicates, trashes, restores and deletes permanently with the right requests", async () => {
    const { fake, service } = await setup();
    fake.on("POST", projectPaths.duplicate(PROJECT_ID), jsonResponse(201, project({ id: "copy", name: "Holiday (copy)" })));
    fake.on("DELETE", projectPaths.project(PROJECT_ID), new Response(null, { status: 204 }));
    fake.on("POST", projectPaths.restore(PROJECT_ID), jsonResponse(200, project()));
    fake.on("DELETE", projectPaths.project(PROJECT_ID), new Response(null, { status: 204 }));

    assert.equal((await service.duplicateProject(PROJECT_ID)).id, "copy");
    await service.trashProject(PROJECT_ID);
    assert.equal((await service.restoreProject(PROJECT_ID)).deleted_at, null);
    await service.deleteProjectPermanently(PROJECT_ID);

    assert.deepEqual(fake.calls[0].body, {});
    assert.deepEqual(query(fake.calls[1]), {});
    assert.deepEqual(query(fake.calls[3]), { permanent: "true" });
    assert.equal(fake.pending(), 0);
  });

  it("renews the access token once on a 401 and retries", async () => {
    const { fake, service } = await setup();
    fake.on("GET", projectPaths.project(PROJECT_ID), errorResponse(401, "unauthorized"));
    fake.on("POST", "/api/v1/auth/refresh", jsonResponse(200, tokens("2")));
    fake.on("GET", projectPaths.project(PROJECT_ID), jsonResponse(200, project()));
    assert.equal((await service.getProject(PROJECT_ID)).name, "Holiday");
    assert.equal(fake.calls.at(-1).headers.Authorization, "Bearer access-2");
  });
});

describe("projects service: history", () => {
  it("computes the operation window before a sequence", () => {
    assert.equal(operationWindow(1, 50), null);
    assert.deepEqual(operationWindow(5, 50), { afterSequence: 0, limit: 4 });
    assert.deepEqual(operationWindow(121, 50), { afterSequence: 70, limit: 50 });
    assert.deepEqual(operationWindow(121, 1000), { afterSequence: 0, limit: 120 });
  });

  it("returns nothing without a request when the project has no operation", async () => {
    const { fake, service } = await setup();
    assert.deepEqual(await service.listRecentOperations(PROJECT_ID, { beforeSequence: 1 }), { items: [], earlierBefore: null });
    assert.equal(fake.calls.length, 0);
  });

  it("loads the latest operations newest first, then the earlier page", async () => {
    const { fake, service } = await setup();
    const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => operation(from + index));
    fake.on("GET", projectPaths.operations(PROJECT_ID), jsonResponse(200, { items: range(71, 120), next_cursor: null }));
    fake.on("GET", projectPaths.operations(PROJECT_ID), jsonResponse(200, { items: range(21, 70), next_cursor: null }));

    const latest = await service.listRecentOperations(PROJECT_ID, { beforeSequence: 121 });
    assert.deepEqual(query(fake.calls[0]), { after_sequence: "70", limit: "50" });
    assert.equal(latest.items[0].sequence, 120);
    assert.equal(latest.items.at(-1).sequence, 71);
    assert.equal(latest.earlierBefore, 71);

    const earlier = await service.listRecentOperations(PROJECT_ID, { beforeSequence: latest.earlierBefore });
    assert.deepEqual(query(fake.calls[1]), { after_sequence: "20", limit: "50" });
    assert.equal(earlier.items[0].sequence, 70);
    assert.equal(earlier.earlierBefore, 21);
  });

  it("undo sends base_sequence = head and a fresh client_operation_id each time", async () => {
    const { fake, service } = await setup();
    const revert = operation(5, { type: "history.revert", parameters: { to_sequence: 3 } });
    fake.on("POST", projectPaths.undo(PROJECT_ID), jsonResponse(201, revert));
    fake.on("POST", projectPaths.redo(PROJECT_ID), jsonResponse(201, operation(6, { type: "history.revert", parameters: { to_sequence: 4 } })));

    const undone = await service.undo(PROJECT_ID, 4);
    assert.equal(undone.status, "applied");
    assert.equal(undone.operation.sequence, 5);
    const redone = await service.redo(PROJECT_ID, 5);
    assert.equal(redone.status, "applied");

    assert.deepEqual(fake.calls[0].body, { base_sequence: 4, client_operation_id: "uuid-1", author_device: "Web · Linux" });
    assert.deepEqual(fake.calls[1].body, { base_sequence: 5, client_operation_id: "uuid-2", author_device: "Web · Linux" });
  });

  it("maps sequence_conflict, nothing_to_undo and nothing_to_redo to outcomes", async () => {
    const { fake, service } = await setup();
    fake.on("POST", projectPaths.undo(PROJECT_ID), errorResponse(409, "sequence_conflict"));
    fake.on("POST", projectPaths.undo(PROJECT_ID), errorResponse(409, "nothing_to_undo"));
    fake.on("POST", projectPaths.redo(PROJECT_ID), errorResponse(409, "nothing_to_redo"));
    fake.on("POST", projectPaths.restoreVersion(PROJECT_ID, "v-1"), errorResponse(409, "sequence_conflict"));

    assert.deepEqual(await service.undo(PROJECT_ID, 4), { status: "sequence_conflict" });
    assert.deepEqual(await service.undo(PROJECT_ID, 0), { status: "nothing_to_undo" });
    assert.deepEqual(await service.redo(PROJECT_ID, 4), { status: "nothing_to_redo" });
    assert.deepEqual(await service.restoreVersion(PROJECT_ID, "v-1", 4), { status: "sequence_conflict" });
  });

  it("throws other errors, such as project_in_trash", async () => {
    const { fake, service } = await setup();
    fake.on("POST", projectPaths.undo(PROJECT_ID), errorResponse(409, "project_in_trash"));
    await assert.rejects(service.undo(PROJECT_ID, 4), (error) => error.code === "project_in_trash");
  });

  it("resends once with the same client_operation_id after a network failure", async () => {
    const { fake, service } = await setup();
    fake.on("POST", projectPaths.undo(PROJECT_ID), () => {
      throw new TypeError("Failed to fetch");
    });
    fake.on("POST", projectPaths.undo(PROJECT_ID), jsonResponse(200, operation(5, { type: "history.revert", parameters: { to_sequence: 3 } })));
    const outcome = await service.undo(PROJECT_ID, 4);
    assert.equal(outcome.status, "applied");
    assert.equal(fake.calls.length, 2);
    assert.equal(fake.calls[0].body.client_operation_id, fake.calls[1].body.client_operation_id);
  });

  it("gives up after a second network failure", async () => {
    const { fake, service } = await setup();
    const fail = () => {
      throw new TypeError("Failed to fetch");
    };
    fake.on("POST", projectPaths.redo(PROJECT_ID), fail);
    fake.on("POST", projectPaths.redo(PROJECT_ID), fail);
    await assert.rejects(service.redo(PROJECT_ID, 4), (error) => error.kind === "network");
    assert.equal(fake.calls.length, 2);
  });

  it("appends an operation with a generated client_operation_id", async () => {
    const { fake, service } = await setup();
    fake.on("POST", projectPaths.operations(PROJECT_ID), jsonResponse(201, operation(5)));
    await service.appendOperation(PROJECT_ID, { type: "photo.adjust_exposure", parameters: { ev: 1 }, base_sequence: 4 });
    assert.deepEqual(fake.calls[0].body, {
      type: "photo.adjust_exposure",
      parameters: { ev: 1 },
      base_sequence: 4,
      client_operation_id: "uuid-1",
    });
  });
});

describe("projects service: versions", () => {
  it("lists with a cursor, creates, restores and deletes", async () => {
    const { fake, service } = await setup();
    fake.on("GET", projectPaths.versions(PROJECT_ID), jsonResponse(200, { items: [version()], next_cursor: "n" }));
    fake.on("POST", projectPaths.versions(PROJECT_ID), jsonResponse(201, version({ id: "v-2", name: "Final" })));
    fake.on("POST", projectPaths.restoreVersion(PROJECT_ID, "v-1"), jsonResponse(201, operation(5, { type: "history.revert", parameters: { to_sequence: 4 } })));
    fake.on("DELETE", projectPaths.version(PROJECT_ID, "v-1"), new Response(null, { status: 204 }));

    const page = await service.listVersions(PROJECT_ID, { cursor: "c" });
    assert.equal(page.next_cursor, "n");
    assert.deepEqual(query(fake.calls[0]), { limit: "50", cursor: "c" });
    assert.equal((await service.createVersion(PROJECT_ID, " Final ")).name, "Final");
    assert.deepEqual(fake.calls[1].body, { name: "Final" });
    const restored = await service.restoreVersion(PROJECT_ID, "v-1", 4);
    assert.equal(restored.status, "applied");
    assert.deepEqual(fake.calls[2].body, { base_sequence: 4, client_operation_id: "uuid-1", author_device: "Web · Linux" });
    await service.deleteVersion(PROJECT_ID, "v-1");
    assert.equal(fake.pending(), 0);
  });
});

describe("projects: error mapping", () => {
  const http = (status, code, details) => new ApiError("http", "raw server text", { status, code, details });

  it("explains conflicts and trash states", () => {
    assert.match(describeProjectError(http(409, "version_conflict"), "rename").message, /modifié dans un autre onglet/);
    assert.match(describeProjectError(http(409, "sequence_conflict"), "undo").message, /historique a changé/);
    assert.match(describeProjectError(http(409, "project_in_trash"), "rename").message, /dans la corbeille/);
    assert.match(describeProjectError(http(409, "project_not_in_trash"), "delete").message, /Seul un projet dans la corbeille peut être supprimé définiti/);
    assert.equal(describeProjectError(http(409, "nothing_to_undo"), "undo").message, "Il n'y a rien à annuler.");
  });

  it("flags not found and ended sessions", () => {
    const missing = describeProjectError(http(404, "not_found"), "load");
    assert.equal(missing.notFound, true);
    const ended = describeProjectError(http(401, "unauthorized"), "list");
    assert.equal(ended.sessionEnded, true);
  });

  it("maps 422 details to fields", () => {
    const described = describeProjectError(
      http(422, "validation_error", [{ location: ["body", "name"], message: "String should have at least 1 character" }]),
      "create",
    );
    assert.deepEqual(described.fieldErrors, { name: "String should have at least 1 character" });
  });

  it("never shows raw server messages", () => {
    for (const error of [http(500, "internal_error"), new ApiError("network", "x"), new ApiError("timeout", "x"), new Error("boom")]) {
      assert.doesNotMatch(describeProjectError(error, "list").message, /raw server text|boom/);
    }
  });
});

describe("projects: parsing and formatting", () => {
  it("validates project and operation payloads", () => {
    assert.equal(parseProject(project({ deleted_at: "2026-12-03T10:00:00Z" })).deleted_at, "2026-12-03T10:00:00Z");
    assert.throws(() => parseProject(project({ kind: "3d" })));
    assert.throws(() => parseProject(project({ version: -1 })));
    assert.equal(parseOperationPage({ items: [operation(1, { author_device: null })], next_cursor: null }).items[0].author_device, null);
    assert.throws(() => parseOperationPage({ items: [operation(1, { parameters: [] })], next_cursor: null }));
  });

  it("checks names like the API (trimmed, 1 to 200 characters)", () => {
    assert.equal(validateProjectName("   "), "Saisis un nom de projet.");
    assert.equal(validateProjectName("a".repeat(200)), null);
    assert.match(validateProjectName("a".repeat(201)), /au maximum 200/);
    assert.equal(validateProjectName("\u{1F600}".repeat(200)), null);
  });

  it("describes history reverts and devices", () => {
    assert.equal(describeOperation({ type: "history.revert", parameters: { to_sequence: 2 } }), "Historique : retour à l'état n° 2");
    assert.equal(describeOperation({ type: "photo.crop", parameters: {} }), "photo.crop");
    assert.equal(describeWebDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"), "Web · iOS");
    assert.equal(describeWebDevice(undefined), "Web");
  });
});
