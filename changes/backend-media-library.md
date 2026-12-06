# backend-media: library

Branch: claude/backend-media-library
Features: MED-016, MED-017, MED-025, SEC-003, CLD-004 (local storage), CLD-005, CLD-006 (images), PRF-005, PRF-006, PRF-011
Status proposed for each feature:
- MED-016 COMPLETED for local storage (resumable chunked upload): test_media_upload.py::test_chunked_upload_with_resume_then_complete, ::test_interrupted_request_keeps_the_received_bytes, test_media_download.py::test_full_flow_upload_process_thumbnail_download_delete. CLD-003 (S3-compatible storage) stays open.
- MED-017 COMPLETED: test_media_upload.py::test_checksum_mismatch_fails_the_media_and_deletes_the_content.
- MED-025 COMPLETED: test_media_api.py::test_delete_removes_the_record_file_and_thumbnail, ::test_delete_of_a_partial_upload_removes_the_partial_file.
- SEC-003 COMPLETED: test_media_api.py::test_unsupported_type_is_415, ::test_too_large_is_413, test_media_upload.py::test_content_not_matching_the_declared_type_is_422, test_previews.py::test_decompression_bombs_are_refused, test_storage.py::test_path_traversal_and_malformed_keys_are_refused.
- CLD-004 COMPLETED for local storage: test_media_upload.py::test_signed_upload_url_needs_a_valid_unexpired_signature, test_media_download.py::test_signed_file_url_is_checked.
- CLD-005, PRF-005, PRF-006 COMPLETED (database-backed queue; DEC-005 still open): test_jobs.py (retries, cancellation, leases, test_concurrent_workers_never_claim_the_same_job, test_locked_job_is_skipped_on_postgresql), test_workers.py.
- CLD-006 IN_PROGRESS: image thumbnails done (test_previews.py); video/audio previews and proxies need FFmpeg (later decision); HEIC needs a decoder.
- PRF-011 IN_PROGRESS: streaming upload in bounded buffers, ranged download, resumable chunks (tests above); no load test with multi-GB files yet.

## Changes
- Storage interface (app/services/storage.py) with a local filesystem backend: append at offset (flock-protected), put, read range, open, size, exists, delete. Keys are server-generated and validated; resolved paths must stay inside MEDIA_STORAGE_PATH (path traversal and symlink escape refused). Designed so an S3-compatible backend can be added; none is implemented.
- Media model (app/models/media.py), jobs model (app/models/jobs.py). media.project_id is a plain nullable UUID (no foreign key yet).
- Media service: allowlist of 16 types, size limit, sanitized display filename, HMAC-SHA256 signed URLs (method, media id, expiry and resource "content"/"file"/"thumbnail", constant-time comparison), SHA-256 verification, magic-byte sniffing per declared type, cursor pagination, deletion of record + files + cancellation of the media's jobs.
- Job queue (app/services/jobs.py): enqueue in the caller's transaction, atomic claim (FOR UPDATE SKIP LOCKED on PostgreSQL + conditional UPDATE; conditional UPDATE alone on SQLite), lease with reclaim after a worker crash, retries with exponential backoff (5 s, 10 s, 20 s ... capped at 15 min) up to max_attempts, non-retryable JobFailure, cancellation (queued: immediate; running: at the next progress checkpoint; a finished handler never overwrites a cancellation), progress updates, handler registry with on_cancel/on_failure hooks.
- Thumbnail handler (app/services/previews.py): Pillow, EXIF orientation, max 512 px, JPEG, transparent images on white, width/height recorded, explicit 100 MP limit (Image.MAX_IMAGE_PIXELS set too). HEIC/HEIF, video and audio: job succeeded with result {"thumbnail": "unsupported_type"}, media ready, thumbnail_available false.
- Worker: `python -m app.workers.jobs [--poll-interval S]` (graceful stop on SIGTERM/SIGINT), run_once() for tests.

## Interfaces
- Endpoints added (contracts/openapi.json and src/types/api.generated.ts regenerated):
  POST /api/v1/media (201), GET /api/v1/media, GET and DELETE /api/v1/media/{id} (DELETE accepts optional If-Match),
  PUT /api/v1/media/{id}/content (signed, Content-Range), GET /api/v1/media/{id}/upload-status (also returns a fresh signed upload target while pending),
  POST /api/v1/media/{id}/complete (202 {media, job_id}), GET /api/v1/media/{id}/download, GET /api/v1/media/{id}/file (signed, Range),
  GET /api/v1/media/{id}/thumbnail, GET /api/v1/media/{id}/thumbnail/file (signed),
  GET /api/v1/jobs/{id}, POST /api/v1/jobs/{id}/cancel.
- Error codes: unsupported_media_type 415, file_too_large 413, invalid_signature 403, offset_mismatch 409 (+received_bytes), upload_incomplete 409, upload_closed 409, checksum_mismatch 422, content_type_mismatch 422, invalid_content_range 400, range_not_satisfiable 416, media_not_ready 409, thumbnail_not_ready 404, invalid_cursor 422, version_conflict 409, job_not_cancellable 409.
- New tables: media, jobs (migration to generate by the coordinator). Environment variables: none new (uses MEDIA_STORAGE_PATH, MEDIA_MAX_UPLOAD_BYTES, SIGNED_URL_TTL_SECONDS, PUBLIC_API_URL, SECRET_KEY).

## Tests run (commands and results)
- cd backend && .venv/bin/ruff check . && .venv/bin/ruff format --check .: all passed.
- .venv/bin/pytest -q -m "not integration" (SQLite): all pass except test_migrations (no migration for the new tables yet: coordinator).
- TEST_POSTGRES_URL=postgresql://cas@127.0.0.1:55432/cas_media .venv/bin/pytest -q -m "not integration": same; the PostgreSQL-only SKIP LOCKED test runs and passes.

## Limits and manual validation needed
- No S3-compatible backend (owner decision DEC-014 open point 8); no fake S3.
- No FFmpeg: no video/audio thumbnails, no duration_ms; HEIC has no decoder (pillow-heif would be a new dependency).
- No cleanup of abandoned pending uploads yet; no per-user quota (CLD-007); no rate limiting on media endpoints.
- SHA-256 of the whole file is computed during /complete (synchronously); very large files make that request slow.
- Manual: run `python -m app.workers.jobs` next to the API and upload a large file from a browser/iPhone with interruptions.

## Requests to the coordinator
- Generate the Alembic migration for the tables media and jobs (test_migrations fails until then).
- At integration, add the foreign key media.project_id -> projects.id (ON DELETE SET NULL suggested).
- Add a worker service to docker-compose.yml (`python -m app.workers.jobs`) sharing the media volume with the API.
- Optional: add 416 to ERROR_DESCRIPTIONS in app/schemas/errors.py (currently documented as "Error").
