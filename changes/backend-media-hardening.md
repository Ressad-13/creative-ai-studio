# backend-media: hardening

Branch: claude/backend-media-hardening
Features: MED-016, MED-017, SEC-003, CLD-004, CLD-005, PRF-011, SEC (rate limits, isolation)
Status proposed for each feature:
- MED-016 COMPLETED (resume after a page reload with only the media id): test_media_resume.py::test_resume_after_a_reload_with_only_the_media_id, ::test_list_filters_by_status_with_project_and_cursor.
- MED-017 COMPLETED (checksum now verified by the job, request bounded): test_media_upload.py::test_checksum_mismatch_is_detected_by_the_job_which_fails_the_media, ::test_complete_reads_only_the_file_header, ::test_checksum_progress_and_cancellation_while_hashing.
- PRF-011 IN_PROGRESS (chunk size from the setting, bounded complete; no multi-GB load test): test_media_resume.py chunk tests.
- SEC rate limits on media and jobs: test_media_rate_limits.py (all 13 routes).
- SEC isolation of media and jobs: test_media_isolation.py.
- Maintenance (abandoned uploads purge, pluggable sweep): test_media_maintenance.py.

## Changes
- Rate limits (named constants in app/api/routes/media.py and jobs.py, window 60 s, one bucket per endpoint):
  per signed-in user: reads 600/min (list, get, upload-status, download link, thumbnail link, job get), writes 120/min (complete, delete, job cancel), media creation 60/min;
  per client IP: signed-URL routes (PUT /content, GET /file, GET /thumbnail/file) 2400/min each. 429 declared on every route.
  The per-user limits are declared as endpoint parameters (`_limit: GetLimit`), not in `dependencies=[...]`: see Requests to the coordinator.
- Chunk size: the upload target's `chunk_size` is `settings.media_upload_chunk_bytes` (constant UPLOAD_CHUNK_SIZE removed). PUT /content answers 413 `chunk_too_large` (with `chunk_size` and `received_bytes`) when Content-Length, the Content-Range span or the streamed body exceeds it; streamed bytes within the chunk size are kept, nothing beyond is written. A whole-file PUT without Content-Range is one chunk, so it is limited too. `media_max_upload_bytes` stays the file size limit.
- GET /api/v1/media?status=pending_upload|processing|ready|failed (422 otherwise), combinable with project_id and the cursor. GET /{id}/upload-status (owner only) already returned received_bytes and a fresh signed upload target for a pending media; documented and tested as the resume entry point.
- Bounded completion (design choice): POST /{id}/complete only stats the file and reads its first 64 bytes. The magic-byte check (SEC-003) stays synchronous because it is bounded and keeps the invariant that every processing/ready media has a content matching its declared type (downloads are allowed while processing). The SHA-256 of the whole file moved into the processing job (`media.thumbnail`, app/services/previews.py -> `verify_checksum` in app/services/media.py), before the thumbnail: progress 0-39 while hashing (cancellation checked every 64 MiB), 40 (`VERIFIED_PROGRESS`) once verified. A mismatch deletes the file and fails the job with `checksum_mismatch` (not retried); the media becomes failed with received_bytes 0.
  Incremental hashing with a persisted checkpoint was rejected: hashlib cannot serialize a SHA-256 state, and a pure-Python SHA-256 would be far too slow for 5 GB.
- Cancellation of the processing job: before the checksum is verified (progress < 40) the media returns to `pending_upload` (its bytes are kept; POST /complete can be called again); after, it becomes ready without thumbnail (as before). An unverified file never becomes ready.
- Media response: new field `error: {code, message} | null`, the error of the media's latest failed processing job (owner-filtered lookup, one query per page). A content_type_mismatch from /complete is recorded as a failed job (`record_failure`, attempts 0, never claimed), so the media keeps its error; the 422 body now also carries `job_id`.
- Maintenance: `app/services/jobs.py` gets a pluggable registry: `register_maintenance(name)` decorator, `MaintenanceContext(database, settings, storage)`, `MAINTENANCE_MODULES` (modules imported by `load_maintenance()`), `run_maintenance()` (a failing task is logged, the others still run). The worker (`run_worker`) runs a sweep at start and every `--maintenance-interval` seconds (default 900, 0 disables); `app.workers.jobs.run_maintenance` is the never-raising wrapper.
  First task `media.purge_abandoned_uploads`: pending_upload media without activity (updated_at; each chunk updates it) for `ABANDONED_UPLOAD_RETENTION` = 24 h are deleted with their stored bytes, in batches of 200, by a conditional DELETE (a media completed or resumed meanwhile is kept); bytes removed after the commit. Callable from tests: `media_service.purge_abandoned_uploads(db, storage, retention=, now=, batch_size=)`.
  To wire the projects trash purge later: in app/services/projects.py, `@register_maintenance("projects.purge_trash") def task(ctx): ...` (open a session with `ctx.database.sessions()`, commit, return a count), and add "app.services.projects" to `MAINTENANCE_MODULES`.
- Isolation audit: every bearer route goes through `get_owned_media` / `get_owned_job` (owner filter in SQL, 404 not_found otherwise); list filters always include owner_id; signed URLs are bound to method, resource and media id; the processing job checks media.owner_id == job.owner_id; the new error lookup filters by owner. No weakness found; tests added.

## Interfaces
- Endpoints changed (contracts/openapi.json regenerated; src/types/api.generated.ts NOT regenerated: no node_modules in this worktree, please run `npm run api:types`):
  every media and jobs route may answer 429 (Retry-After); GET /api/v1/media gains `?status=`; PUT /{id}/content may answer 413 `chunk_too_large`; POST /{id}/complete no longer answers 422 checksum_mismatch (see below), and its content_type_mismatch 422 carries `job_id`; Media gains `error`.
- New error code: chunk_too_large (413). Behavior change: checksum_mismatch moves from the /complete response to the job error and the media `error`.
- Environment variables, migrations: none (no model change). New worker flag `--maintenance-interval`.

## Tests run (commands and results)
- cd backend && .venv/bin/ruff check . && .venv/bin/ruff format --check .: all passed.
- env -u DATABASE_URL .venv/bin/pytest -q -m "not integration": 584 passed, 1 skipped.
- env -u DATABASE_URL TEST_POSTGRES_URL=postgresql://cas@127.0.0.1:55432/cas_d_media .venv/bin/pytest -q -m "not integration": 584 passed, 1 failed: tests/test_security_inputs.py::test_signed_url_tampering_answers_error_response, a pre-existing flake of the quality test (it builds a "tampered" signature by replacing the last hex digit with "0", which is the genuine signature 1 time in 16); it passes when rerun, and on the start commit it has the same flaw.
- python3 scripts/check_scope.py --base 53b88a0: see the final report.

## Limits and manual validation needed
- Rate limits are counted in memory per process without REDIS_URL (as for every limit).
- A chunk upload resumed exactly while the purge deletes its 24 h idle media can leave an orphan file in that media's directory (the row is gone, the save fails); very unlikely, harmless, not cleaned.
- No load test with multi-GB files; hashing speed in the worker is the storage read speed.
- Manual: reload the web page during an upload and resume from ?status=pending_upload.

## Requests to the coordinator
- Web track (behavior change): after POST /complete answers 202, a checksum mismatch is reported by the job (GET /api/v1/jobs/{id}: status failed, error.code checksum_mismatch) and on the media (status failed, error.code checksum_mismatch); the file is deleted, so the client must create a new media to retry. The web client already polls the job: map a failed job with checksum_mismatch to its existing checksum message. content_type_mismatch is still a 422 from /complete. A cancelled processing job can now leave the media in pending_upload (complete again). New 413 chunk_too_large: use `chunk_size` from the upload target (it already does). Show `media.error` for failed media.
- Quality track: tests/test_security_rate_limits.py sends unauthenticated requests to every route with a rate_limit in `dependencies=[...]`; a per="user" limit answers 401 there, so it cannot pass. That is why the media/jobs per-user limits are endpoint parameters (covered by tests/test_media_rate_limits.py, which also checks unique bucket names and 429 in the contract). If that test learns to sign in for per="user" routes, the coordinator can move them to `dependencies=[...]`. Also fix the 1-in-16 flake in test_security_inputs.py::test_signed_url_tampering_answers_error_response (flip the last digit instead of forcing "0").
- Optional setting: `MEDIA_UPLOAD_RETENTION_HOURS` (or similar) in app/core/config.py if the 24 h retention must be configurable; it is the constant `ABANDONED_UPLOAD_RETENTION` for now.
- docker-compose worker: pass `--maintenance-interval` if a value other than 15 min is wanted.
- Run `npm run api:types` to regenerate src/types/api.generated.ts.
