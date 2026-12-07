# backend-projects: studio-ops

Branch: claude/backend-projects-studio-ops
Features: PRJ-013 (non-destructive edit model, video and audio parts); research items V1, A1, G3 (docs/research/studios-first-work.md)
Status proposed for each feature:
- PRJ-013: IN_PROGRESS (API: validated video.* and audio.* operations with their replayed states — test_operations_video.py, test_operations_audio.py; clients remain)
- V1 video.* contract v1, A1 audio.* contract v1, G3 operation catalog: API done, no client yet (test_operations_video.py, test_operations_audio.py, test_operations_catalog.py)

## Changes
- Shared parameter bases (backend/app/schemas/operations_parameters.py): `OperationParameters` (extra fields refused), `NonEmptyParameters` (at least one field, `minProperties: 1` in its JSON Schema), `TimeMs` (int ms, 0..24 h). photo models now use them and have docstrings (used as catalog descriptions); photo behaviour unchanged.
- Registry (backend/app/services/operations_types.py): one `Namespace(prefix, types, legacy, check)` per studio (photo, video, audio); unknown types of these namespaces → 422 unknown_operation_type (`known_types` of that namespace); other namespaces still free JSON. `check_media(...)` generalizes the photo.source check (owner, type prefix, ready). Time checks: `time_outside_media` (422, `media_duration_ms`) only when Media.duration_ms is known. Validation still runs after the idempotency lookup, so a retry is never refused.
- video.* (backend/app/schemas/operations_video.py, backend/app/services/projects_video.py). Clips are named by client-generated `clip_id` (UUID); values are absolute; times are integer ms; `in_ms`/`out_ms` are source points, `out_ms` null = end of media; tracks 0..7; at most 500 clips.
  - `video.clip_add {clip_id, media_id, track, start_ms, in_ms?=0, out_ms?=null}`: ready `video/*` media of the owner (media_not_found, media_not_a_video, media_not_ready); clip_already_exists, too_many_clips.
  - `video.clip_trim {clip_id, in_ms, out_ms, start_ms?}`, `video.clip_move {clip_id, track? , start_ms?}` (one required), `video.clip_split {clip_id, at_ms, new_clip_id}` (at_ms a source point strictly inside the clip, else time_outside_clip; the new clip follows on the same track with the same volume), `video.clip_remove {clip_id}`, `video.clip_volume {clip_id, gain_db? (-60..12), muted?}` (one required). Unknown clip → clip_not_found.
  - Overlaps on a track are not arbitrated in v1.
- audio.* (backend/app/schemas/operations_audio.py, backend/app/services/projects_audio.py): `audio.source {media_id}` (ready `audio/*`, else media_not_audio), `audio.gain {gain_db}` (-60..12), `audio.fade {fade_in_ms?, fade_out_ms?}` (0..600000, one required), `audio.trim {in_ms, out_ms}` (out_ms null = end), `audio.region_set {region_id, start_ms, end_ms, label?}` (create or replace; label ≤ 100 chars, trimmed, "" → null; at most 500, too_many_regions), `audio.region_remove {region_id}` (region_not_found).
- States: both replay `analyze_history(...).effective()` (same resolution as undo/redo/version restore, like the photo state). Operations that cannot apply (unknown clip/region, duplicate id, parameters stored before validation, other namespaces) change nothing and are listed in `ignored_sequences`.
- Catalog (backend/app/schemas/operations_catalog.py, backend/app/services/operations_catalog.py): built from the registry; JSON Schema from `model_json_schema()`, with the meaningless `"default": null` of non-nullable optional fields removed and the description flattened.
- Tests changed: `video.trim` / `audio.fx.reverb_2` used as "free" types in test_operations_api.py, test_projects_photo.py, test_operations_concurrency.py are now `text.trim` / `effects.fx.reverb_2` (video.*/audio.* are validated now); test_projects_rate_limits.py counts 19 routes.

## Interfaces
- Endpoints added (contracts/openapi.json and src/types/api.generated.ts regenerated), all signed-in, per-user read limit (600/min, own bucket):
  - `GET /api/v1/projects/operation-types` → `OperationCatalog {catalog_version: 1, json_schema_dialect, reserved_namespaces: ["history"], namespaces: [{namespace, state_endpoint, state_schema_version, project_kinds}], types: [{type, namespace, name, description, parameters_schema}]}` (types sorted; legacy photo.adjust_exposure not listed). Declared before `/{project_id}`.
  - `GET /api/v1/projects/{id}/video-state` → `VideoState {schema_version: 1, project_id, head_sequence, clips: [{clip_id, media_id, track, start_ms, in_ms, out_ms|null, duration_ms|null, end_ms|null, gain_db, muted}], duration_ms|null, applied_sequences, ignored_sequences}`; clips ordered by (track, start_ms, clip_id); duration_ms 0 when empty, null when a clip end is unknown. 409 not_a_video_project unless kind video or mixed.
  - `GET /api/v1/projects/{id}/audio-state` → `AudioState {schema_version: 1, project_id, head_sequence, source_media_id|null, gain_db, fade: {fade_in_ms, fade_out_ms}, trim: {in_ms, out_ms|null}, regions: [{region_id, start_ms, end_ms, label|null}], applied_sequences, ignored_sequences}`; 409 not_an_audio_project unless kind audio or mixed.
- Changed: POST .../operations validates video.* and audio.* (new 422 codes: media_not_a_video, media_not_audio, time_outside_media, time_outside_clip, clip_not_found, clip_already_exists, too_many_clips, region_not_found, too_many_regions). A client sending free-form video.*/audio.* types is now refused (none found in src/, e2e/ or ios/).
- Events, environment variables, migrations: none (operations stay JSON).

## Tests run (commands and results)
- cd backend && TEST_POSTGRES_URL=postgresql+psycopg://cas@localhost:55432/cas_l3_ops .venv/bin/pytest -q tests/test_operations*.py tests/test_projects*.py tests/test_openapi_contract.py tests/test_security_rate_limits.py tests/test_route_discovery.py : 366 passed (PostgreSQL). New: test_operations_video.py 39, test_operations_audio.py 39, test_operations_catalog.py 5.
- cd backend && .venv/bin/ruff check . && .venv/bin/ruff format --check . : all checks passed, 129 files already formatted.
- npm run -s api:types:check : API types are up to date with contracts/openapi.json.
- python3 scripts/check_scope.py --base claude/integration-1d : all within track backend-projects.

## Limits and manual validation needed
- The server never decodes media: time points are checked only against Media.duration_ms when it is recorded (nothing records it for video/audio yet: V3/A3). With an unknown duration, points are accepted as sent and `out_ms` may stay null.
- audio times are checked against the source at append time; a later audio.source change does not re-validate earlier trim/regions. Fades are not checked against the trimmed length (a player shortens them).
- Clip/region checks replay the log at the head on each video/audio append (linear in the log, like undo/redo and the states).
- video.*/audio.* operations are accepted on projects of any kind; only the state endpoints are restricted by kind.
- No rendering, no export, no playback: the states describe edits only.
