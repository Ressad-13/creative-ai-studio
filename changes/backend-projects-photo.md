# backend-projects: photo

Branch: claude/backend-projects-photo
Features: CLD-008 (projects part), PRJ-007, PRJ-013, PRJ-015, PRJ-017 (API parts); API foundation for PHO-011, PHO-012, PHO-014, PHO-016, PHO-017, PHO-019 to PHO-025
Status proposed for each feature:
- PRJ-017 Trash: IN_PROGRESS (API now complete: purge_trash with a 30-day retention — test_projects_purge.py; the worker wiring and the web/iOS screens remain)
- PRJ-007 Undo/redo, PRJ-015 Restore a version: IN_PROGRESS (API: restore edge case fixed, every combination checked against a reference model — test_operations_history_property.py, test_operations_undo_redo.py::test_a_restore_*; client rendering remains)
- PRJ-013 Non-destructive edit model: IN_PROGRESS (API: per-type validated photo operations and the server-side photo state — test_projects_photo.py)
- CLD-008 Rate limiting: IN_PROGRESS (every projects route limited per user — test_projects_rate_limits.py; other tracks' routes are theirs)
- PHO-011/012/014/016/017/019..025: NOT_STARTED stays right (only the operation contract exists; no editor, no rendering)

## Changes
- Rate limits (backend/app/api/routes/projects.py): every route has `rate_limit(..., per="user")`, one bucket per endpoint (`projects_<name>`), constants `RATE_WINDOW_SECONDS = 60`, `READ_LIMIT = 600` (GET), `WRITE_LIMIT = 120` (create, rename, delete, restore, duplicate, versions create/restore/delete), `OPERATION_LIMIT = 600` (append, undo, redo: editors send many small operations). 429 declared on every route.
- Trash purge (backend/app/services/projects.py):
  `purge_trash(db: Session, *, retention: timedelta = TRASH_RETENTION, now: datetime | None = None, batch_size: int = TRASH_PURGE_BATCH_SIZE) -> int`
  with `TRASH_RETENTION = timedelta(days=30)` and `TRASH_PURGE_BATCH_SIZE = 500`. Deletes, for every owner, at most batch_size projects whose deleted_at is older than now - retention (oldest first), with their operations and versions; returns how many. The DELETE re-checks the condition (a project restored meanwhile is kept). Media attached to a purged project stay in the library (project_id SET NULL by the FK). It flushes; the caller commits, and calls again while the result equals batch_size. ValueError for a negative retention or batch_size < 1.
  Suggested maintenance hook: `while purge_trash(db) == TRASH_PURGE_BATCH_SIZE: db.commit()` then `db.commit()`.
- History edge case (backend/app/services/operations.py): a version restore is now recorded as `history.revert {"to_sequence": n, "version_id": "<uuid>"}` and always clears redo, even when it lands on the state an undo (or a redo, or the current state) would reach. Before, a restore was classified only by the states it moved between, so restoring a version equal to the state before the tip counted as an undo and allowed a redo, contradicting the documented "a version restore clears redo". Undo and redo keep `{"to_sequence": n}` (unambiguous); history.revert entries without version_id (written before this change) keep the old classification, so existing logs resolve exactly as before. `load_log` is shared by undo/redo and the photo state.
- Operation type registry (backend/app/schemas/operations_photo.py, backend/app/services/operations_types.py): registered `photo.*` types have pydantic parameter models validated in strict JSON mode (numbers must be JSON numbers, booleans JSON booleans, unknown fields refused) and are stored normalized. Called inside append_operation after the idempotency lookup, so a retry of a stored operation is never refused.
  - `photo.source {"media_id"}`: the media must exist and belong to the project's owner (otherwise 422 media_not_found, identical for another user's media and an unknown id), be an image (`image/*`, else media_not_an_image) and be ready (else media_not_ready). Reads app.models.media.Media only; no media service import.
  - `photo.adjust`: non-empty subset of exposure (-5..5 EV), contrast, highlights, shadows, whites, blacks, temperature, tint, vibrance, saturation (-100..100, 0 neutral).
  - `photo.crop {"x","y","width","height", "aspect_ratio"?}`: normalized to the source, inside the image (x + width <= 1, y + height <= 1, width and height > 0); aspect_ratio "W:H" (1..999) or null. (0, 0, 1, 1) means no crop.
  - `photo.rotate`: quarter_turns (0..3, clockwise) and/or angle (-45..45 degrees).
  - `photo.flip`: horizontal and/or vertical (booleans).
  - Values are absolute: an operation sets the fields it names; a new crop replaces the whole crop.
  - Errors: 422 invalid_operation_parameters with `details[]` (location starting with ["body", "parameters", ...]), 422 unknown_operation_type for any other photo.* type (with `known_types`). Other namespaces (video.*, audio.*, ...) still accept any JSON object.
  - Legacy: `photo.adjust_exposure` is still accepted with free parameters (used by e2e/projects-live.spec.ts, test_security_*.py, test_integration_acceptance_1b.py, which this track may not edit) and is ignored by the photo state. See requests.
- Photo state (backend/app/services/projects_photo.py, route GET /api/v1/projects/{id}/photo-state): replays the log up to head_sequence with analyze_history (the same resolution as undo/redo/restore), then folds the effective registered photo operations.

## Interfaces
- Endpoint added (contracts/openapi.json and src/types/api.generated.ts regenerated): `GET /api/v1/projects/{project_id}/photo-state` → `PhotoState`:
  ```
  {"schema_version": 1, "project_id", "head_sequence", "source_media_id": uuid | null,
   "adjust": {exposure, contrast, highlights, shadows, whites, blacks, temperature, tint, vibrance, saturation},
   "crop": {x, y, width, height, aspect_ratio | null},
   "rotation": {quarter_turns, angle}, "flip": {horizontal, vertical},
   "applied_sequences": [int], "ignored_sequences": [int]}
  ```
  Neutral defaults (0, full crop, no rotation or flip). ignored_sequences lists effective operations that are not registered photo operations (other namespaces, legacy types, parameters stored before validation). 409 not_a_photo_project for kinds video, audio, mixed; 404 for another user's or an unknown project; readable in the trash. source_media_id may name a media deleted since. schema_version is incremented on incompatible changes; new fields may be added compatibly.
- Changed: POST .../operations may answer 422 invalid_operation_parameters, unknown_operation_type, media_not_found, media_not_an_image, media_not_ready for photo.* types. POST .../versions/{version_id}/restore stores `version_id` next to `to_sequence`. Every projects route can answer 429 (Retry-After).
- Events, environment variables, migrations: none (no model change).

## Tests run (commands and results)
- cd backend && .venv/bin/ruff check . && .venv/bin/ruff format --check . : all checks passed, 112 files already formatted.
- cd backend && env -u DATABASE_URL .venv/bin/pytest -q -m "not integration" : 637 passed, 1 skipped, 16 failed, 3 deselected. The 16 failures are all tests/test_security_rate_limits.py::test_every_rate_limited_endpoint_answers_429_per_client[<projects route>] (401 instead of 429: incompatible with per="user" limits, see Requests).
- cd backend && env -u DATABASE_URL TEST_POSTGRES_URL=postgresql://cas@127.0.0.1:55432/cas_d_projects .venv/bin/pytest -q -m "not integration" : 638 passed, 16 failed (the same 16), 3 deselected.
- Track tests alone (tests/test_projects*.py tests/test_operations*.py): 225 passed on SQLite, 225 passed on PostgreSQL.
- Property test sanity: with the version_id rule disabled (old classification), test_operations_history_property.py fails 10 of 13 tests; with it, all pass.
- npm run api:types:check : API types are up to date with contracts/openapi.json.
- New test files: test_projects_rate_limits.py, test_projects_purge.py, test_operations_history_property.py, test_projects_photo.py, test_projects_isolation.py; updated: test_operations_undo_redo.py, test_operations_history.py, test_projects_versions.py, test_operations_concurrency.py (non-photo type for a race test).

## Limits and manual validation needed
- The photo request parameter models are not OpenAPI components (they are validated inside the free-form `parameters` object); clients take them from this note and app/schemas/operations_photo.py.
- photo.* operations are accepted on projects of any kind (only the photo state is restricted to kind photo).
- The photo state replays the whole log on each request (linear in its length, like undo/redo).
- No rendering: the state describes the edits; applying them to pixels is the studio's job.

## Requests to the coordinator
- tests/test_security_rate_limits.py::test_every_rate_limited_endpoint_answers_429_per_client sends unauthenticated requests to every discovered rate-limited route and expects 429, which a `per="user"` limit can never answer (401 comes first, by design of rate_limit). It fails for the 16 projects routes on this branch (and will for any per-user route of other tracks). Suggested change: in rate_limited_routes(), record `call.__name__` and skip `per_user` dependencies there (or sign a user in for them); per-user routes are covered here by tests/test_projects_rate_limits.py (pre-filled limiter, per-user isolation, real 120-request run).
- Wire `app.services.projects.purge_trash` into the worker maintenance hook (signature above).
- Migrate the remaining `photo.adjust_exposure` usages (e2e/projects-live.spec.ts, backend/tests/test_security_inputs.py, test_security_authorization.py PATTERN_SAMPLES, test_integration_acceptance_1b.py) to `photo.adjust {"exposure": ...}` or a non-photo namespace, then remove LEGACY_PHOTO_TYPES from app/schemas/operations_photo.py.
