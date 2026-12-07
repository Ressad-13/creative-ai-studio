# web: media-library

Branch: claude/web-media-library
Features: MED-016, MED-017, MED-025 (web client side), MED-001, MED-009, MED-010, MED-007 (partial), UIX-003, UIX-010
Status proposed for each feature:
- MED-016 web client COMPLETED for local storage (the backend part is in changes/backend-media-library.md; CLD-003 S3 still open):
  live e2e `media-live.spec.ts › a real image is uploaded, gets a thumbnail from the worker, is downloaded and deleted`
  (desktop and mobile, real backend + PostgreSQL + real worker); unit `MediaUpload: automatic resume` (7 tests: network
  error, interrupted chunk, offset_mismatch, expired signature, proactive URL renewal, no renewal loop with a skewed clock,
  backoff + retry, 429 Retry-After / 5xx), `MediaUpload: pause, resume, cancel`, `UploadQueue`; e2e mocked `resumes
  automatically after a lost connection`, `an upload can be paused and resumed`, `a cancelled upload is deleted on the server`.
- MED-017 web client COMPLETED: unit `media-sha256.test.mjs` (FIPS vectors, both hashing paths against node:crypto),
  `checksum_mismatch is final`; e2e `refused files show the server's reason`.
- MED-025 web client COMPLETED: e2e `the detail panel … deletes after confirmation` (If-Match: version) and the live test.
- MED-001 / MED-009 / MED-010 IN_PROGRESS: image library grid with signed thumbnails and metadata panel work (e2e
  `lists files with thumbnails or placeholders…`, live test checks the worker's thumbnail decodes); no folders, tags, search
  or sorting (not in the API).
- MED-007 IN_PROGRESS: status filter is client-side over the loaded pages (the list endpoint has no status parameter).
- UIX-003 / UIX-010: every media e2e test runs on desktop and on `mobile` (Pixel 7); 44 px controls (e2e `the library fits
  the viewport and its controls are at least 44 px tall`, `an upload can be paused…` measures the pause button); progress
  bar transition and pulses are disabled by the global prefers-reduced-motion rule.

## Changes
- `src/types/media.ts`: aliases of the generated types (Media, MediaCreate, MediaCreated, MediaList, MediaCompleted,
  UploadTarget, UploadStatus, UploadProgress, SignedLink, Job, JobError), the error codes and the 16-type allowlist.
- `src/services/media/` (framework-free, unit tested):
  - `sha256.ts`: SHA-256 in the browser. crypto.subtle has no incremental API, so files <= 256 MiB are read once and hashed
    with crypto.subtle; larger files are read in 4 MiB slices through an incremental pure-TypeScript SHA-256 (bounded
    memory, up to the backend's 5 GiB limit; slower than native: roughly 100-300 MB/s on a laptop, less on a phone).
  - `chunking.ts` (next chunk from received_bytes, `Content-Range: bytes start-end/total` with inclusive end),
    `content-types.ts` (File.type or extension fallback for HEIC/FLAC/…, accept attribute), `parsers.ts` (runtime
    validation of every response), `media-api.ts` (authorized calls through SessionManager.authorizedRequest; /complete gets
    a 10 min timeout because the server hashes the file synchronously), `chunk-transport.ts` (PUT to the signed URL without
    bearer token; XHR in the browser for in-chunk progress with a 60 s stall timeout, fetch fallback with a 5 min limit),
    `errors.ts` (message + retryable for every media/job error code; 5xx texts never shown), `job-polling.ts` (GET
    /jobs/{id} with growing intervals until succeeded/failed/cancelled, tolerates transient failures, gives up waiting
    after 10 min without failing), `upload.ts` (MediaUpload state machine: queued, hashing, creating, uploading, paused,
    retrying, completing, processing, done, failed, cancelled), `upload-queue.ts` (one network upload at a time; processing,
    paused and finished uploads free the slot), `media-files.ts` (thumbnail fetched through its signed link and shown from a
    blob: URL; download by navigating to the signed file URL, which answers Content-Disposition: attachment).
  - Resume rules: network error / timeout / 429 (Retry-After) / 5xx -> backoff 1, 2, 4, 8, 15, 30 s (6 tries, then a
    retryable failure with a Retry button) and GET upload-status before resuming; offset_mismatch, invalid_signature and
    upload_closed -> immediate upload-status resync (fresh signed URL; at most 3 resyncs without progress); the URL is
    renewed 30 s before expires_at unless the local clock makes it look expired on arrival; upload_incomplete on complete ->
    resync and resume (twice at most); a lost answer to complete is recovered from GET /media/{id}; checksum_mismatch,
    content_type_mismatch, unsupported_media_type, file_too_large, invalid_content_range are final. Pause aborts the chunk in
    flight (the server keeps the received bytes); cancel aborts and DELETEs the media.
- Route `src/app/media-library/page.tsx` (static, prerendered; takes precedence over `/[module]` for this slug) and
  `src/modules/media/`: session gate (redirects to `/account/sign-in?next=%2Fmedia-library` when signed out), drop zone +
  file picker (multiple, allowlisted types), upload queue (per-file state pill, progressbar with aria-valuetext,
  pause/resume/retry/cancel buttons named per file, polite live region announcing phase changes and every 25 %), grid with
  thumbnails or a type icon placeholder, status filter (aria-pressed), cursor pagination ("Load more files"), optional
  `?project_id=` filter (also sets project_id on new uploads), detail panel in a native modal `<dialog>` (metadata, download,
  delete with an explicit confirmation step, If-Match version, focus moved to the confirmation and returned to the card or
  to the "Your files" heading). Media-specific SVG icons live in `src/modules/media/components/media-icons.tsx` (no shared
  file edited).
- Tests: `tests/unit/media-{sha256,chunking,upload,services}.test.mjs` (51 tests) with
  `tests/unit/support/fake-media-server.mjs` (in-memory media API with failure injection, served as a fetch function);
  `e2e/media-library.spec.ts` (12 tests x 2 projects) with `e2e/support/mock-media-api.ts`; `e2e/media-live.spec.ts` with
  `e2e/support/png.ts` (real PNG encoder, standard library).

## Interfaces
- Endpoints added or changed: none (client only). Consumes /api/v1/media* and /api/v1/jobs/{id} as in contracts/openapi.json.
- Environment variables (e2e only): `E2E_WORKER_DATABASE_URL` (falls back to DATABASE_URL) for the live test to run the
  worker; `E2E_MEDIA_STORAGE_PATH` when the API uses a non-default MEDIA_STORAGE_PATH. Without a worker database the live
  test is skipped (like a backend answering 503). Migrations: none.

## Tests run (commands and results)
- `npm run test:unit`: 110 tests, 110 pass (51 new).
- `NEXT_PUBLIC_API_URL=https://api.ci.invalid npm run check`: typecheck, lint, build pass; `/media-library` prerendered static.
- Live backend: `cd backend && DATABASE_URL=postgresql://cas@127.0.0.1:55432/cas_webmedia .venv/bin/alembic upgrade head`,
  uvicorn on 127.0.0.1:8002 with APP_ENV=development, CORS_ORIGINS=http://localhost:3000, MEDIA_STORAGE_PATH in a temporary
  directory, PUBLIC_API_URL=http://localhost:8002; then
  `NEXT_PUBLIC_API_URL=http://localhost:8002 E2E_WORKER_DATABASE_URL=postgresql://cas@127.0.0.1:55432/cas_webmedia E2E_MEDIA_STORAGE_PATH=<dir> npx playwright test --trace off`:
  88 passed (all suites, desktop and mobile, including the live media test and accounts-live). The dev server ran on port
  3000 because playwright.config.ts fixes the frontend URL.

## Limits and manual validation needed
- The status filter only covers loaded pages (no `status` query parameter on GET /api/v1/media).
- Files above 256 MiB are hashed by the pure-TypeScript SHA-256: correct (tested) but slower; on a phone a multi-GB file
  takes minutes before the upload starts. A Web Worker would keep the page more fluid (not done).
- Uploads live in the page: leaving or reloading the page stops them (the server keeps the received bytes, but there is no
  resume across reloads yet; the incomplete media appears as "Incomplete" and can be deleted).
- One upload at a time; no video/audio thumbnails (backend: FFmpeg not decided); HEIC has no thumbnail (backend).
- Manual: upload a large file from an iPhone with airplane mode toggled during the upload; check the drop zone with real
  drag and drop on desktop (Playwright uses the file picker).

## Requests to the coordinator
1. Worker bug (backend-media track): `python -m app.workers.jobs` / `run_once` fail on the first claim with
   `NoReferencedTableError: Foreign key associated with column 'media.owner_id' could not find table 'users'`, because the
   worker never imports every model. Fix: call `app.models.load_all_models()` in `app/workers/jobs.py` (main and run_once)
   or in `job_service.load_handlers()`. The live test calls `load_all_models()` itself before `run_once`.
2. CSP (`src/config/security-headers.ts`): connect-src already allows the API origin, so uploads (PUT to the signed URL)
   and thumbnail fetches work; img-src (`'self' data: blob:`) does not allow the API origin, so thumbnails are fetched and
   shown from blob: URLs (works, no change required). Optional: add the API origin to img-src to let `<img>` load signed
   thumbnail URLs directly (browser caching, no blob bookkeeping). Downloads are navigations and are not affected.
3. `src/config/modules.ts`: the media library module could move from `not_started` to `in_progress` (its route now serves a
   working screen; the planned capability list still includes folders, tags and search, which do not exist).
4. Navigation: no change needed (`/media-library` is already in the "Manage" section); the `/[module]` page still
   prerenders a status page for `media-library` through generateStaticParams, shadowed by the static route. Optionally
   exclude implemented modules there.
5. `playwright.config.ts`: allow the frontend port/URL to be set by environment (e.g. E2E_FRONTEND_URL), so parallel agents
   can run e2e suites at the same time; the mocks in e2e/support use the origin http://localhost:3000.
6. Backend (optional): a `status` filter on GET /api/v1/media, and `max_bytes`/`received_bytes` extras are not readable
   through the web ApiError (only code/message/details are parsed); the client resynchronizes with upload-status instead.
