# quality: webkit-large

Branch: claude/quality-webkit-large (from claude/integration-1d at 53b88a0)
Features: SEC (rate limits per user, request body limit, authorization), PRF-011 (multi-GiB resumable
upload), MED-016/017 (resume, browser SHA-256), UIX (Safari on iPhone checks)
Status proposed for each feature:
- PRF-011 (large resumable upload): COMPLETED on the backend side. Evidence:
  tests/test_load_large_uploads.py::test_multi_gigabyte_upload_with_cuts_resume_and_ranged_download (3 GiB, real uvicorn,
  SQLite and PostgreSQL, and on claude/backend-media-hardening). Browser side: e2e/large-upload-network-cut.spec.ts
  (300 MB and 200 MB, desktop and mobile Chromium).
- SEC per-user rate limits: tests ready for the backend tracks. They pass on this base (no per-user route yet), on
  claude/backend-media-hardening and on claude/backend-projects-photo.
- Safari on iPhone: NOT verified on WebKit. The WebKit download is blocked by the network policy (see Limits).
- Tests only: no application code changed.

## Changes
- backend/tests/test_security_rate_limits.py:
  - Discovery walks the whole `route.dependant` tree, so it finds limits declared in `dependencies=[...]`, as
    endpoint parameters (`_limit: Annotated[None, rate_limit(...)]`, as backend-media does) and in sub-dependencies.
    It reads `per` from the inner function (`per_user` / `per_ip`).
  - Per-IP routes keep the existing test.
  - New `test_every_per_user_limit_counts_per_user_not_per_ip` runs on every discovered per-user route. It checks:
    - with no token or an invalid token the answer is 401 and nothing is counted (limit+1 requests each);
    - one user spending the quota from two IPs and two sessions shares one quota: 429 from a third IP too;
    - a second user behind the same IP keeps a full quota.
  - `test_per_user_limits_are_discovered_and_checked` does the same on probe routes (one per-user in `dependencies`,
    one per-IP as a parameter), so the check runs even before any route uses per="user".
  - The public account flows must be limited per IP.
  - Checked: a per-IP limit passed to the per-user check fails it.
- backend/tests/test_security_authorization.py:
  - A per-user limit is only allowed on protected operations that declare HTTPBearer, 401 and 429.
  - The 404 matrix gets a fresh limiter for each call, so a per-user 429 never hides the 404 under test.
  - Operation type `test.edit` instead of the legacy `photo.adjust_exposure`.
- backend/tests/test_security_body_limit.py (new, default suite):
  - Covers every operation with a JSON body, read from the OpenAPI document (18 today, found automatically).
  - Each answers 413 `request_too_large` for a declared Content-Length above 1 MiB and for a chunked body that
    passes 1 MiB.
  - Each 413 has the exact ErrorResponse, the security headers and CORS. It comes before authentication and before
    any database work: the test app has no database, and the requests carry a bad or missing token.
  - A body at the limit is read (422).
- backend/tests/test_load_large_uploads.py (new; skipped unless RUN_LARGE_TESTS=1, no marker needed). It starts a
  real uvicorn on 127.0.0.1:8301 (LARGE_TEST_PORT) with a temporary MEDIA_STORAGE_PATH and SQLite, or
  TEST_POSTGRES_URL.
  - Free disk is checked first. The default size is 3 GiB (LARGE_UPLOAD_BYTES), reduced to keep 8 GiB free; the
    test is skipped below 2 GiB.
  - The file comes from a deterministic stream (1 MiB pseudo-random blocks, each stamped with its index, MP4
    signature). The test never writes it to disk.
  - It is uploaded in chunks of the server's `chunk_size`, with five cuts mid-chunk over raw sockets: clean close,
    TCP reset, headers only, a reset in the middle of the file, a cut near the end.
  - After each cut, upload-status settles. The server keeps at most what was sent. Resending from the old offset
    answers 409 `offset_mismatch` with the real `received_bytes`. The upload resumes with the fresh signed URL.
  - Server RSS is sampled every 50 ms from /proc. Growth over the warmed-up baseline must stay under 160 MiB.
  - Completion answers 202. The real worker then runs in-process and the media must end `ready`. The checksum is
    verified on /complete on this base and by the job on backend-media-hardening, so this holds either way.
  - Ranged downloads: start, across a chunk boundary, 1 MiB in the middle, last byte, suffix. 416 beyond the end,
    with `Content-Range: bytes */size`.
  - The full download is cut after a third by a TCP reset, then resumed with `Range: bytes=N-`. The combined
    SHA-256 equals the expected one, and RSS stays bounded.
  - The media is deleted and the storage is left empty.
  - 413 before reading on the real server, for 7 route cases (POST accounts, POST auth/sessions, POST projects with and
    without a token, PATCH project, POST operations, POST media):
    - a declared Content-Length of 1 MiB + 1 with no body byte sent is answered in under 3 s;
    - a chunked body is cut at the limit;
    - both answers carry the security headers.
- backend/tests/test_security_inputs.py:
  - The tampered-signature case now always changes the last character. Forcing "0" left the signature valid when
    it already ended in "0", so the test failed about 1 run in 16; seen once in a full run.
  - Operation type `test.edit`.
- backend/tests/test_integration_acceptance_1b.py: operation type `test.edit` (its parameters include `media_id`,
  which the strict photo.* models refuse).
- e2e/large-upload-network-cut.spec.ts (new; real backend, skipped on 503):
  - Setup: a real account through the API, with its refresh token seeded in localStorage. The file is built inside
    the page (a few hundred MiB of 1 MiB Blob parts, E2E_LARGE_MB, default 300) and given to the real "Choose
    files" input through DataTransfer.
  - Above 256 MiB the browser hashes it with the incremental SHA-256 over Blob slices.
  1. Offline mid-upload: `context.setOffline(true)` after at least 4 chunks, so the row shows "Connection lost,
     retrying" and the server has only part of the file. Then back online: the upload resumes automatically through
     upload-status, the server verifies it, and the row shows "Making thumbnail". Chunk start offsets never go
     backwards.
  2. Aborted chunk requests (`route.abort("connectionreset")` on the 3rd and 4th PUT, 200 MB): the same range is
     resent, then the upload completes.
  3. Resume after a page reload (`test.fixme`): written against the web track's selectors ("Unfinished uploads", input
     `Resume upload of <file>: pick the same file`), which are not in this base. With `.fixme` removed it passes on
     claude/integration-1d, desktop and mobile. Remove `.fixme` when integrating.
- e2e/webkit-safari-risks.spec.ts (new; written for the `iphone` project, runs on every project, real backend):
  - crypto.subtle: present in a secure context, gives the known "abc" vector, and whole-Blob and sliced reads hash
    the same. Blob.slice is exact at 1 MiB boundaries and at the end.
  - File input: a 12 MiB + 3 file through `setInputFiles` is sent as the exact Content-Ranges (8 MiB, then the odd
    tail). The POSTed `checksum_sha256` equals node's.
  - Session: the refresh token in localStorage is rotated, survives a reload and works in a second tab.
  - Native `<dialog>`: is `:modal`, focus starts inside, Escape closes it and focus returns to the opener.
  - Layout, on 4 pages: no horizontal overflow; the shell is at least the viewport height (dvh); the viewport meta
    has width=device-width and not viewport-fit=cover, since no safe-area padding exists.
  - Touch targets, phone viewports only: every visible control is at least 44 x 44 px on 4 pages, except inline
    links in sentences.

## Bugs found
- No application bug. On every version tested: memory stays bounded for 3 GiB (RSS +5 MiB on upload and
  download), resume is exact after every kind of cut, ranges are right, and every JSON route answers the 413 before
  reading the body.
- Test bug (my track) fixed: the 1-in-16 flaky tampered signature, described above.

## Interfaces
- Endpoints added or changed: none (contracts/openapi.json unchanged).
- Environment variables (tests only): RUN_LARGE_TESTS, LARGE_UPLOAD_BYTES, LARGE_TEST_PORT (backend); E2E_LARGE_MB (e2e).

## Tests run (commands and results)
- WebKit: `PLAYWRIGHT_BROWSERS_PATH=/home/user/.pw-webkit npx playwright install webkit` (Playwright 1.63, WebKit
  26.6, build 2359) failed: the proxy answered 403 "no rule or allowlist entry allows host" for cdn.playwright.dev and
  playwright.download.prss.microsoft.com. Tried twice. Nothing was left in /home/user/.pw-webkit; /opt/pw-browsers
  was not touched. So `E2E_WEBKIT=1 --project=iphone` could not be run.
- cd backend && .venv/bin/ruff check . && .venv/bin/ruff format --check . : all checks passed.
- env -u DATABASE_URL .venv/bin/pytest -q -m "not integration" (SQLite): 574 passed, 6 skipped, 3 deselected.
- env -u DATABASE_URL TEST_POSTGRES_URL=postgresql://cas@127.0.0.1:55432/cas_d_quality .venv/bin/pytest -q -m
  "not integration": 575 passed, 5 skipped, 3 deselected.
  - Skips: the 4 large tests without RUN_LARGE_TESTS; the per-user parametrization, empty until a route uses
    per="user"; and, on SQLite, the existing PostgreSQL-only test.
- RUN_LARGE_TESTS=1 env -u DATABASE_URL .venv/bin/pytest -q -s tests/test_load_large_uploads.py: 4 passed in 31 s.
  - 3.00 GiB in 384 chunks of 8 MiB, about 155 MiB/s on loopback.
  - Server RSS: baseline 95 MiB, peak 100 MiB on upload, 99 MiB on download.
  - Also passed with TEST_POSTGRES_URL (cas_d_quality).
  - An earlier version, which also sent the last ~2.5 GiB as one request cut after 1 GiB, passed with peak RSS
    100 MiB. That shape was dropped because backend-media now answers 413 chunk_too_large above chunk_size.
- After-merge check: `git archive` of claude/backend-media-hardening and of claude/backend-projects-photo into a scratch
  folder, this branch's test files copied in, then pytest run on test_security_rate_limits, _authorization,
  _body_limit, _inputs and test_integration_acceptance_1b. Results: 160 passed and 163 passed.
  RUN_LARGE_TESTS=1 test_load_large_uploads.py on backend-media-hardening: 4 passed. A simulated per-user limit on
  projects and media in this tree (not committed) also passed.
- e2e: my own servers, backend on 8301 (PostgreSQL cas_d_quality) and `next dev` on 3301:
  `E2E_FRONTEND_PORT=3301 NEXT_PUBLIC_API_URL=http://localhost:8301 npx playwright test <spec> --project=desktop
  --project=mobile`.
  - large-upload-network-cut.spec.ts: 2 passed and 1 fixme per project.
  - webkit-safari-risks.spec.ts: 11 passed, 1 skipped (touch targets on desktop).
  - Existing suite on this base, desktop and mobile Chromium: 58 passed per project (with
    E2E_WORKER_DATABASE_URL=postgresql://…/cas_d_quality).
  - On a `git archive` of claude/integration-1d, with fresh `npm ci` and its own servers on the same ports: large
    spec with the reload test un-fixme'd, 6 passed; webkit spec, 11 passed, 1 skipped.
- python3 scripts/check_scope.py --base 53b88a0: see the final report.
- Every server I started was stopped. The temporary storage, the scratch copies and the 3 GiB test files are
  deleted. The large test removes its own temporary folder.

## Limits and manual validation needed
- WebKit (Safari on iPhone) is not verified: the free browser download is blocked by the session's network policy.
  - To run it: allow cdn.playwright.dev (or playwright.download.prss.microsoft.com), then
    `npx playwright install webkit` (and `npx playwright install-deps webkit` if system libraries are missing), then
    `E2E_WEBKIT=1 npx playwright test --project=iphone`.
  - The Safari-specific risks are in e2e/webkit-safari-risks.spec.ts and e2e/large-upload-network-cut.spec.ts.
  - WebKit-only failures to watch for: `DataTransfer` file assignment (Safari 14.1+); `crypto.subtle` exists only in
    secure contexts (localhost or HTTPS, never a LAN IP over http); `context.setOffline` support in WebKit; the
    memory of a 300 MB in-page Blob on iPhone.
  - A real iPhone is still needed for: Safari's toolbar resize with dvh, the home indicator area, and file picking
    from Photos (HEIC conversion).
- Sign-up is limited to 10 per hour per IP. A full live e2e run plus these specs signs up more than 10 accounts
  from 127.0.0.1, so I restarted the backend (in-memory limiter) between batches. Requests to the coordinator.
- With the media limits of backend-media-hardening (600 reads per minute per user, 2400 per IP on signed URLs), the
  discovered-limit tests send several thousand requests per route. On that branch the five security files take
  about 3 minutes.
- The per-user parametrized test is empty (skipped) on this base until a route module uses per="user". The probe
  route test covers the logic meanwhile.
- The browser large tests prove resume and server-side verification, not browser memory. Playwright cannot measure
  the renderer's RSS; Chrome's trace or a real iPhone are needed for that.

## Requests to the coordinator
- Allow the Playwright download hosts (cdn.playwright.dev, playwright.download.prss.microsoft.com) for the
  agents' environment, or provide WebKit 26.6 (build 2359) somewhere, so the `iphone` project can run.
- Add a setting for the sign-up rate limit (or for all limits) in test and CI environments, so a full live e2e run
  does not hit 429 on sign-up. Do not raise the production defaults.
- When claude/web-resume-dashboard is in the base, remove `test.fixme` from
  e2e/large-upload-network-cut.spec.ts › "a large upload interrupted by a page reload…". It passes on
  claude/integration-1d.
- Optionally, a CI job with RUN_LARGE_TESTS=1 (it needs about 11 GiB of free disk with the defaults; set
  LARGE_UPLOAD_BYTES=2147483648 for a smaller runner).
