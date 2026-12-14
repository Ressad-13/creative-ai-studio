# backend-workflows: Workflow Studio

Branch: claude/workflow-studio (backend track `backend-workflows`, web track `web`)
Features: AUT-001 (batch of operations on media), AUT-003 (reusable recipes), AUT-005 (automatic
actions on import), Workflow Studio module.
Status proposed:
- AUT-003 IN_PROGRESS: workflows (typed node graphs) saved per user and executed for real on
  images: tests/test_workflows_graph.py, tests/test_workflows_api.py, tests/test_workflows_runs.py.
- AUT-005 IN_PROGRESS: "on media import" trigger for images (JPEG, PNG, WebP, TIFF):
  test_an_import_automation_runs_on_each_imported_image.

## Changes
- Models (backend/app/models/workflows.py): `workflows` (graph JSON/JSONB, trigger manual |
  media_import, optimistic `version`, optional project), `workflow_runs` (graph snapshot, status,
  attempt, current job, error), `workflow_run_nodes` (state, error, output, saved media per node),
  `workflow_run_logs` (journal). Migration 0005_workflows (down_revision 0004).
- Graph (services/workflows_graph.py): catalog of node types with typed ports (image, text) and
  parameter specs; validation returns issues (unknown type/port, incompatible port types, one
  connection per input, missing input, invalid/missing parameter, cycle, no output, AI node
  unavailable, unused node warning) and the topological order. Drafts may be saved invalid.
- Nodes, all real (services/workflows_images.py, Pillow, images only): image from library, text,
  resize, crop, rotate, convert JPEG/PNG/WebP, brightness/contrast/saturation, text watermark, save
  to library (new media, original untouched, then the usual media.thumbnail job). AI generation:
  calls the configured generation engine; without one it is `available: false` and a graph using
  it cannot run (no simulation).
- Execution (services/workflows_engine.py): job `workflow.run` (max_attempts 1) through the
  PostgreSQL job queue; topological order; node states and journal committed live; intermediate
  images stored under media/<owner>/workflow-runs/<run>/ (purged with the account, removed when
  the run succeeds or is deleted); resume from the failed node (succeeded nodes and saved outputs
  are not redone); cancellation through the job queue (on_cancel hook).
- Automation (services/workflows_automation.py): SQLAlchemy session hooks detect a media going
  processing -> ready and queue the owner's valid media_import workflows in the same transaction.
  Skips workflow outputs (no loop), generation results and non-decodable types.

## Web (track `web`)
- /workflow-studio (src/app/workflow-studio, src/modules/workflow-studio): list of workflows and
  recent runs; editor with a node palette (click or drag onto the canvas), a canvas (drag nodes,
  drag or tap an output port then an input port to connect, arrow keys move the focused node,
  Delete removes it, Escape cancels a connection), a list view for touch screens (steps as
  expandable cards, connections chosen with native selects), an inspector generated from the
  server's node catalog, live validation (same rules as the server), save with optimistic
  version, run with input image picker, live polling (2 s) of the run, per-node status, journal,
  cancel and resume. Targets 44 px; design tokens only (themes).
- src/services/workflows: types, parsers, API client and error messages, pure graph functions.
- src/config/modules.ts: one entry `workflow-studio` (status in_progress), authorized exception.

## Interfaces
- Endpoints (contracts/openapi.json, TS types and Swift copy regenerated): GET /api/v1/workflows,
  POST, GET/PATCH/DELETE /{id}, GET /node-types, POST/GET /{id}/runs, GET /runs,
  GET/DELETE /runs/{run_id}, POST /runs/{run_id}/cancel, POST /runs/{run_id}/resume.
- Migration 0005_workflows. No new setting or dependency.
- Integration point for the coordinator: the handler and the import hook are imported at the
  bottom of app/models/workflows.py (loaded by load_all_models in the API and in the worker), to
  avoid editing HANDLER_MODULES in app/services/jobs.py (backend-media track). They can move to
  HANDLER_MODULES at integration.
- .github/tracks.json: new track `backend-workflows`.

## Required change outside this track (quality track, NOT committed here)
tests/test_security_authorization.py::test_another_users_ids_answer_404_everywhere fails until
make_resources creates a workflow and a run (new path parameters workflow_id and run_id). The
helper exists (tests/test_workflows_support.py `make_workflow_resources`); with this patch the
11 tests of that file pass:

```diff
@@ -288,8 +288,12 @@ def make_resources(api: TestClient, headers: dict[str, str]) -> dict[str, str]:
 
     me = api.get("/api/v1/accounts/me", headers=headers).json()["id"]
     generation_id = insert_generation(api.app.state.database, uuid.UUID(me))
+    from tests.test_workflows_support import make_workflow_resources
+
+    workflow_ids = make_workflow_resources(api, headers)
     sessions = api.get("/api/v1/auth/sessions", headers=headers).json()["items"]
     return {
+        **workflow_ids,
         "session_id": sessions[0]["id"],
         "project_id": project_id,
         "version_id": version.json()["id"],
```

## Tests run (commands and results)
- `pytest tests/test_workflows*.py tests/test_migrations.py` on SQLite and on PostgreSQL
  (TEST_POSTGRES_URL): 40 passed.
- `pytest tests/test_media*.py tests/test_generation*.py tests/test_jobs.py ...`: 319 passed
  (the import hook does not change the media flows).
- `pytest tests/test_openapi_contract.py tests/test_check_scope_script.py`: passed;
  `npm run api:types:check`: up to date.

- `node --test tests/unit/workflow-graph.test.mjs` (16 tests) and `npm run test:unit`: all pass.
- `npx playwright test e2e/workflow-studio.spec.ts --project=desktop --project=mobile`
  (under the shared flock): 5 passed, 1 skipped (canvas mouse drag is desktop only).

## Limits and manual validation needed
- The canvas has no zoom or minimap; large graphs scroll. The list view is the default on touch
  screens and small viewports. Not checked on a real iPhone (WebKit only in CI).
- Images only on the server (JPEG, PNG, WebP, TIFF). HEIC, RAW, video and audio are refused
  with `unsupported_input` (decoded on the device only).
- A resumed run uses its own graph snapshot: to apply edited parameters, start a new run.
- The watermark uses Pillow's bundled default font (no font choice).
- No real AI engine exists: the AI node is tested with the fake engine of the tests only.
