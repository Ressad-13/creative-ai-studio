# web: projects-ui

Branch: claude/web-projects-ui
Features: PRJ-001, PRJ-002, PRJ-003, PRJ-004, PRJ-007, PRJ-015, PRJ-016, PRJ-017 (web client), UIX-003, UIX-010
Status proposed for each feature (the API side is already done by backend-projects-history):
- PRJ-001 Create: COMPLETED (web) — e2e `shows the empty state, validates and creates a project, then opens it`, live
  `projects can be created, edited, versioned and trashed through the real API`; unit `creates a project with a trimmed name`.
- PRJ-002 Rename: COMPLETED (web) — e2e `renames with If-Match and recovers from a version conflict`, live test; unit
  `renames with If-Match carrying the known version`, `surfaces version_conflict…`.
- PRJ-003 Duplicate: COMPLETED (web) — e2e `duplicates, moves to the trash and restores`; unit `duplicates, trashes, restores…`.
- PRJ-004 Delete and PRJ-017 Trash: COMPLETED (web) — e2e `the trash restores a project and deletes another permanently after
  confirmation`, `duplicates, moves to the trash and restores`, live test (trash from the detail page, restore from the trash view).
- PRJ-007 Undo/redo: COMPLETED (web) — e2e `lists the history and handles undo, redo and their conflicts`, `disables Undo after
  nothing_to_undo`, live test (undo, redo, nothing_to_redo); unit `undo sends base_sequence = head and a fresh client_operation_id…`,
  `maps sequence_conflict, nothing_to_undo and nothing_to_redo to outcomes`, `resends once with the same client_operation_id…`.
- PRJ-015 Restore a version and PRJ-016 Named versions: COMPLETED (web) — e2e `creates, restores and deletes named versions`, live
  test (create, sequence_conflict on a stale head then restore); unit `lists with a cursor, creates, restores and deletes`.
- UIX-003/UIX-010: every project e2e test runs on desktop and on the `mobile` project (Pixel 7); e2e `controls are at least 44 px
  and the page fits the viewport`.

## Changes
- `src/types/projects.ts`: aliases of the generated schemas (Project, ProjectCreate, ProjectUpdate, ProjectDuplicate, ProjectPage,
  ProjectOperation, ProjectOperationCreate, ProjectOperationPage, ProjectHistoryRevert, ProjectVersion, ProjectVersionCreate,
  ProjectVersionPage), kinds, name policy (1–200), error codes. Every other module imports project types from this file only.
- `src/services/projects/`: `projects-api.ts` (`createProjectsService(requester)`, bound to the SessionManager's
  `authorizedRequest`, so every call carries the bearer token and gets the single refresh-and-retry on 401): list with
  `limit`/`cursor`/`only_deleted`, create, get, rename with `If-Match: "<version>"`, duplicate, trash, restore, permanent delete,
  operation history window (latest N operations via `after_sequence`, then "earlier" pages), append, undo/redo/version restore
  returning `{status: applied | sequence_conflict | nothing_to_undo | nothing_to_redo}` with `base_sequence = head_sequence` and a
  fresh `crypto.randomUUID()` client_operation_id per action (resent once with the same id after a network failure or timeout,
  which the API answers idempotently), versions list/create/delete. `parsers.ts` (runtime validation), `errors.ts`
  (`describeProjectError`: user-facing messages per code, 422 details to fields, not-found and ended-session flags, raw server
  messages never shown), `device.ts` (author_device = "Web · <platform family>", nothing identifying).
- Pages: `src/app/project-management/page.tsx` (static route, takes precedence over the `[module]` status page; prerendered static)
  and `src/app/project-management/[projectId]/page.tsx` (client view reading the id with useParams inside `<Suspense>`; partial
  prerender).
- `src/modules/projects/`: `projects-view.tsx` (list, "Load more" cursor pagination, empty states, Projects/Trash toggle with
  aria-pressed, restore and two-step permanent delete), `create-project-dialog.tsx` (name + kind), `project-detail-view.tsx`
  (rename with version_conflict recovery: the latest project is reloaded and shown with a focused warning; duplicate with a link to
  the copy; move to trash with confirmation; trash banner with restore, read-only state), `history-panel.tsx` (operations newest
  first with sequence, type, date and author device; Undo/Redo; Refresh; "Load earlier operations"; sequence_conflict reloads the
  project and history; nothing_to_undo/nothing_to_redo disable the button until the head moves; Redo is also disabled when the head
  operation is not a history.revert, since the API can then only answer nothing_to_redo), `versions-panel.tsx` (create, list with
  cursor, restore, two-step delete), `session-gate.tsx` + `use-projects-session.ts` (signed out: redirect to
  `/account/sign-in?next=<path>`; session check failed: message with retry), `confirm-action.tsx`, `notice.tsx` (persistent polite
  live region), `format.ts`, `routes.ts`.
- `src/components/ui/dialog.tsx` (new: native `<dialog>` modal, Escape/backdrop close, focus on `[data-autofocus]`, focus returned
  to the opener) and `src/components/ui/action-icon.tsx` (new SVG icons plus, undo, redo, copy, restore, refresh, history, bookmark,
  pencil in the same stroke style, kept out of icon.tsx to avoid conflicts with the parallel media branch). No existing shared file
  was modified.
- Tests: `tests/unit/projects-service.test.mjs` (25 tests), `e2e/projects.spec.ts` (13 mocked-route tests × 2 projects, reusing
  `e2e/support/mock-accounts-api.ts`), `e2e/projects-live.spec.ts` (real backend; skipped when the backend answers 503).

## Interfaces
- Endpoints added or changed: none (client only). Consumes every /api/v1/projects path of contracts/openapi.json.
- Events, environment variables, migrations: none.

## Tests run (commands and results)
- `npm run test:unit`: 84 tests, 84 pass (25 new).
- `NEXT_PUBLIC_API_URL=https://api.ci.invalid npm run check`: typecheck, lint and build pass.
- Live backend: `DATABASE_URL=postgresql://cas@127.0.0.1:55432/cas_webprojects .venv/bin/alembic upgrade head` (head 0002), uvicorn
  on 127.0.0.1:8000 (APP_ENV=development, CORS_ORIGINS=http://localhost:3000), `next dev` on 3000, then
  `E2E_REUSE_SERVERS=1 NEXT_PUBLIC_API_URL=http://localhost:8000 npx playwright test --trace off`: 90 passed (26 new mocked, 2 live).

## Limits and manual validation needed
- Ports: playwright.config.ts hardcodes the frontend at http://localhost:3000 and `e2e/support/mock-accounts-api.ts` answers CORS
  for that origin only, so the suite cannot run on 3001 without a coordinator change; it was run on 3000/8000 while they were free.
- Undo availability is not computed on the client (the server's analyze_history needs the whole log): Undo is enabled whenever
  head_sequence > 0 and is disabled after a nothing_to_undo answer until the head moves.
- The error body's extra fields (current_version, head_sequence) are not read: ApiError (src/services/api/client.ts, shared) does
  not keep them, so conflicts are resolved by reloading the project instead.
- Operation parameters are not rendered (only the type and, for history.revert, the target state): studio-specific rendering comes
  with the studios.
- The trash view has no "empty the trash" action (no bulk endpoint).

## Requests to the coordinator
1. `src/config/modules.ts`: set `project-management` to `status: "in_progress"` (or `implemented` after integration review); the
   `/project-management` route now serves the real screens instead of the status page. Its `plannedCapabilities` still mention
   "Recent projects and thumbnails", which are not implemented.
2. Navigation needs no change (the module entry already links to `/project-management`).
3. Optionally fold `src/components/ui/action-icon.tsx` into `icon.tsx` after integrating the media branch.
4. Optionally let `playwright.config.ts` read the frontend port from an environment variable (and the mock CORS origin from the same
   value) so two web agents can run e2e suites in parallel.
5. Optionally keep extra error fields in `ApiError` (e.g. `extra: Record<string, unknown>`), so clients can use `current_version`
   and `head_sequence` without a reload.
