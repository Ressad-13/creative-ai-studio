# web: resume-dashboard

Branch: claude/web-resume-dashboard
Features: MED-016 (resume after reload, web), DSH (recent projects), PRJ/MED (project media in the UI), UIX-003, UIX-010; API
limits (413 request_too_large, 429 Retry-After) in the project and media clients
Status proposed for each feature:
- MED-016 web, resume across page reloads: COMPLETED. Evidence: live e2e `media-resume-live.spec.ts › an upload stopped by a
  reload is resumed with the same file and completes` (real backend + PostgreSQL, desktop and mobile: the server receives only
  1000 bytes, the page is reloaded, a tampered file is refused, the right file continues with `Content-Range: bytes 1000-…`,
  completes, the project page lists the file and the dashboard lists the project); mocked e2e `media-resume.spec.ts` (5 tests × 2);
  unit `MediaUpload: resume after a page reload` (3), `checkResumeFile` (5), `listPendingUploads` (4).
- DSH "Recent projects": COMPLETED (web). e2e `dashboard.spec.ts › dashboard recent projects` (5 tests × 2: signed-out placeholder
  unchanged, list with links and covers, empty, error + retry, 429); unit `project cover (dashboard)` (2).
- Project media section (project page): COMPLETED (web). e2e `dashboard.spec.ts › project media section` (3 tests × 2).
- API limits: COMPLETED (web clients). Unit `api-limits.test.mjs` (9 tests); e2e `a 429 on the library shows the wait…`,
  `a 429 with a short Retry-After is retried automatically…`, `a rename refused with 413 request_too_large…`.
- UIX-003/UIX-010: every new e2e test runs on desktop and on `mobile` (Pixel 7), with 44 px measurements and a horizontal
  overflow check (`resume controls are at least 44 px…`, `signed in: latest projects…`, `lists the project's files…`).

## Changes
- Resume (MED-016): `src/services/media/resume.ts` (`listPendingUploads`: GET /api/v1/media?status=pending_upload&limit=200, also
  filtered on `status` client-side, so it works with a backend that ignores the parameter (then up to 5 pages are scanned and
  the UI says when the scan was partial); `checkResumeFile`: name, then size, then SHA-256 against the pending media).
  `upload.ts` gets `resumeFrom: { media, checksum }`: no hashing and no POST, the run starts with GET upload-status (received_bytes,
  fresh signed URL) and continues through the existing engine (backoff, resync, complete, job polling).
  `upload-queue.ts`: `addResumed`, `hasMedia`. UI: `src/modules/media/components/pending-uploads.tsx` ("Unfinished uploads" with
  received progress, Resume = file picker, check progress, clear refusal messages from `resume-messages.ts`, Discard with a
  confirmation step, If-Match version, focus kept in the section), `use-pending-uploads.ts`; wired into `media-library.tsx`
  (an unfinished upload resumed in the page is shown only in the queue). No localStorage hint is stored (nothing about the file
  is kept in the browser; the server is the record).
- API limits: `src/services/api/rate-limit.ts` (`withRateLimitRetry`: a GET answered 429 with Retry-After <= 5 s is retried once
  after that delay; writes are never resent; `waitAdvice` for messages). Applied to the projects service reads (list, get,
  operations, versions) and media reads (list, get, signed links). `describeProjectError` and `describeMediaError`: 413
  request_too_large ("too large for the server…", distinct from file_too_large) and 429 with the delay ("Too many requests. Wait
  30 s and try again."); server texts are never shown.
- Dashboard (DSH): `src/modules/dashboard/components/recent-projects.tsx` replaces the static Projects card: signed in, the 6 latest
  updated projects (links, kind, date) with a cover from `src/services/media/project-cover.ts` (GET
  /api/v1/media?project_id=…&status=ready&limit=1, used only for a ready image with a thumbnail) loaded by
  `use-project-cover.ts` when the row nears the viewport (IntersectionObserver), neutral icon otherwise; loading, empty ("Create a
  project"), error with retry (focus kept on retry). Signed out: the former placeholder, word for word.
- Project page: `src/modules/projects/components/project-media.tsx` ("Media" card: up to 12 files of the project with thumbnails and
  status, "Add files" link to `/media-library?project_id=<id>`, empty and error states).
- Icons: `src/components/ui/action-icon.tsx` and `src/modules/media/components/media-icons.tsx` merged into
  `src/components/ui/icon.tsx` (same 24×24 grid, stroke and attributes, so the rendered SVG is unchanged); every import updated.
- `src/components/ui/button.tsx`: `Button` accepts `ref` (focus management).
- Tests: `tests/unit/media-resume.test.mjs` (14), `tests/unit/api-limits.test.mjs` (9); `e2e/media-resume.spec.ts`,
  `e2e/dashboard.spec.ts`, `e2e/media-resume-live.spec.ts`; `e2e/support/mock-media-api.ts` gains `?status=` support
  (`honorStatusFilter`), a `list` override and `fallbackOthers` (to combine with the projects mocks); `e2e/media-library.spec.ts`
  ignores the extra unfinished-uploads list call in its cursor assertion.

## Interfaces
- Endpoints added or changed: none (client only). Uses `GET /api/v1/media?status=` (added by backend-media in parallel; tolerated
  when absent).
- Events, environment variables, migrations: none.

## Tests run (commands and results)
- `npm run test:unit`: 158 tests, 158 pass (23 new).
- `NEXT_PUBLIC_API_URL=https://api.ci.invalid npm run check`: typecheck, lint and build pass.
- Live: `cd backend && env DATABASE_URL=postgresql://cas@127.0.0.1:55432/cas_d_web .venv/bin/alembic upgrade head`; uvicorn on
  127.0.0.1:8101 (APP_ENV=development, DATABASE_URL=…/cas_d_web, REDIS_URL=redis://127.0.0.1:56379/0,
  CORS_ORIGINS=http://localhost:3101, PUBLIC_API_URL=http://localhost:8101, MEDIA_STORAGE_PATH=<temp dir>); `next dev --port 3101`
  with NEXT_PUBLIC_API_URL=http://localhost:8101; then
  `E2E_REUSE_SERVERS=1 E2E_FRONTEND_PORT=3101 NEXT_PUBLIC_API_URL=http://localhost:8101 E2E_WORKER_DATABASE_URL=postgresql://cas@127.0.0.1:55432/cas_d_web E2E_MEDIA_STORAGE_PATH=<temp dir> npx playwright test --trace off`:
  144 passed, 0 skipped, 0 failed (desktop and mobile; includes accounts-live, projects-live, media-live and the new
  media-resume-live). Both servers were stopped afterwards.

## Limits and manual validation needed
- The browser cannot reopen a file by itself after a reload: the user picks it again. Hashing a large file to check it takes the
  same time as before the first upload (pure-TS SHA-256 above 256 MiB).
- Without the backend `status` filter, unfinished uploads older than the 1000 most recent media are not found (the UI says the
  scan was partial).
- The dashboard cover is the project's most recent media only (limit=1 as specified); with a backend that ignores `status=ready`,
  a project whose newest media is not a ready image shows the icon even if an older image exists.
- Only reads are retried automatically on 429 (Retry-After <= 5 s); uploads keep their own backoff, which honours Retry-After.
- Manual: resume on an iPhone after closing Safari (file picker from Photos may rename HEIC files to JPEG, which then fails the
  name check, by design).

## Requests to the coordinator
1. `src/config/modules.ts`: `project-management` and `media-library` can move to `in_progress` (or `implemented` after review);
   the project module's planned capability "Recent projects and thumbnails" is now provided by the dashboard.
2. `src/config/security-headers.ts` (optional): adding the API origin to img-src would let thumbnails load from signed URLs
   directly instead of blob: URLs (not required).
3. Optional: keep extra error fields (`current_version`, `received_bytes`, `max_bytes`) in `ApiError`.
