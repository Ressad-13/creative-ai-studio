# quality: acceptance

Branch: claude/quality-acceptance
Features: SEC (authorization, input validation, rate limiting), PRF-011 (large resumable upload, end to end); stage 1B completion criterion (ROADMAP.md)
Status proposed for each feature:
- Stage 1B completion criterion: the API part passes end to end on SQLite and PostgreSQL
  (test_integration_acceptance_1b.py::test_stage_1b_completion_criterion), except stored files
  left behind by account deletion (bug 1, xfail test_account_deletion_removes_the_stored_files).
- Tests only: no application code changed. Feature statuses are left to the owning tracks.

## Changes
- backend/tests/test_integration_acceptance_1b.py: the criterion as one API test. Sign-up, email
  verification through the outbox (token read from the link), sign-in, project, a real 3+ MiB
  JPEG uploaded in 1 MiB chunks with a real disconnection mid-chunk (raw ASGI), upload-status
  resume, offset_mismatch, upload_incomplete, completion with SHA-256 check, worker run_once
  (thumbnail job succeeds, 2048x1536 recorded), list (all and per project), download through the
  signed URL (whole file, explicit, open and suffix ranges, 416), thumbnail, three operations,
  undo, named version. A second user gets 404 on all 22 id-taking operations (same code as an
  unknown id), empty lists, cannot attach media to the project, and their own signed URLs
  re-pointed at the other media fail exactly as for a nonexistent media. Account deletion: every
  row in every table referencing users.id (found from the metadata, plus project operations and
  versions) is gone, the other user's rows are unchanged, old token 401, old signed URL 404,
  sign-in 401.
- backend/tests/test_security_authorization.py: matrix built from app.openapi(). Every /api/v1
  operation outside a 9-entry public allowlist (6 account flows, 3 signed-URL endpoints) must
  answer 401 (code unauthorized, WWW-Authenticate: Bearer) with no token, an empty bearer, a
  non-bearer scheme, an unknown, an expired and a revoked (signed-out) token; request bodies are
  generated from the request schemas, so validation never hides a missing check. Every
  operation with a path id answers 404 for another user's id and for a random id; the owner's
  resources are unchanged afterwards. An unknown path parameter fails the test with a message.
  Also: protected operations declare HTTPBearer and 401 in the contract, the allowlist has no
  stale entry, refresh tokens are not access tokens, inactive users are refused, signed
  endpoints refuse unsigned or forged requests. Checked by adding a temporary unauthenticated
  route (not committed): three tests failed as intended.
- backend/tests/test_security_inputs.py: oversized JSON bodies (8 MiB strings, 50 000 keys),
  over-long strings, Unicode (RTL override, combining marks, zero width, emoji) round trips,
  NUL characters, filenames with traversal, CR/LF header injection and control characters
  (sanitized; Content-Disposition safe), malformed ids on every path of the contract (10 kinds,
  from OpenAPI), invalid limits and 17 malformed cursors on every list endpoint (from OpenAPI),
  huge after_sequence, huge and negative numbers in bodies, If-Match garbage (nothing changes),
  16 Content-Range garbage values (nothing beyond the header written, completion refused), Range
  garbage on downloads, SQL-injection-like strings stored and read back literally in every text
  field, malformed JSON, wrong content type, NaN, 50 000-deep nesting, reserved operation types,
  405/404, signed URL tampering. Every error is checked with assert_safe_error: ErrorResponse
  shape, snake_case code, no stack trace, SQL, driver, path or file name, security headers.
- backend/tests/test_security_rate_limits.py: rate-limited endpoints discovered from the route
  modules (closure of app.api.deps.rate_limit, so a new limited endpoint is covered
  automatically); for each: limit+1 requests answer 429 too_many_requests with Retry-After within
  the window, ErrorResponse and security headers; X-Forwarded-For / X-Real-IP / Forwarded do not
  reset the quota; another client address (TestClient(client=...)) keeps its quota; buckets are
  per endpoint; the quota returns after Retry-After. The six public account flows must be rate
  limited and every limited operation documents 429. Per-user and per-email limits:
  sign-in lockout (too_many_attempts), verification emails, password checks. A frozen limiter
  clock avoids window roll-over flakiness.

## Bugs found
1. Account deletion leaves the user's stored files. POST /api/v1/accounts/me/deletion calls
   services/accounts.py delete_account, which only deletes the users row (the database cascades),
   so media originals, thumbnails and partial uploads stay under
   MEDIA_STORAGE_PATH/media/<user id hex>/. Test:
   tests/test_integration_acceptance_1b.py::test_account_deletion_removes_the_stored_files
   (xfail strict, SQLite and PostgreSQL). Fix suggestion: before deleting the user, collect the
   storage keys of their media (and thumbnails), delete the row, commit, then delete the keys
   (as media.delete_media does), or remove the user's storage folder; cancel their jobs first.
2. NUL characters (U+0000) in JSON strings answer 500 on PostgreSQL. PostgreSQL text/JSONB
   refuses them (psycopg DataError "PostgreSQL text fields cannot contain NUL (0x00) bytes" or
   UntranslatableCharacter), the error is unhandled and the API answers 500 internal_error.
   Affected: project name (create and rename), version name, display_name, operation parameter
   values and keys, author_device, and the sign-in email (lookup query). SQLite stores them.
   Test: tests/test_security_inputs.py::test_nul_characters_never_cause_a_server_error[<case>]
   (8 cases, xfail strict on PostgreSQL only). Fix suggestion: reject control characters (at
   least U+0000) in string schemas with 422, including inside operation parameters, and treat
   a NUL in the sign-in email as invalid credentials.
3. Huge after_sequence answers 500. GET /api/v1/projects/{id}/operations with after_sequence
   (or a cursor {"s": n}) above the column range is sent to the database: OverflowError on
   SQLite for n >= 2**63, NumericValueOutOfRange on PostgreSQL for n >= 2**31 (sequence is
   INTEGER). Tests: tests/test_security_inputs.py::test_huge_after_sequence_is_handled[2147483648]
   (xfail strict on PostgreSQL only) and [9223372036854775808] (xfail strict on both). Fix
   suggestion: bound after_sequence (Query le=2**31-1) and the decoded cursor value, or answer an
   empty page when it is above head_sequence.

## Interfaces
- Endpoints added or changed: none (tests only; contracts/openapi.json unchanged).
- Events, environment variables, migrations: none.

## Tests run (commands and results)
- cd backend && .venv/bin/ruff check . && .venv/bin/ruff format --check . : all checks passed.
- env -u DATABASE_URL .venv/bin/pytest -q -m "not integration" (SQLite): 523 passed, 1 skipped,
  3 deselected, 2 xfailed (bugs 1 and 3).
- env -u DATABASE_URL TEST_POSTGRES_URL=postgresql://cas@127.0.0.1:55432/cas_quality
  .venv/bin/pytest -q -m "not integration": 515 passed, 3 deselected, 11 xfailed (bug 1,
  bug 2 x8, bug 3 x2).
- Each xfail was run with --runxfail and fails for the stated reason (3 files left; 500
  internal_error).
- python3 scripts/check_scope.py --base 70a2eaa: all changed files within track quality.

## Limits and manual validation needed
- Signed-URL endpoints answer 403 invalid_signature (not 404) to a URL re-pointed at another
  user's media; the signature is checked before any lookup, so the answer is identical for an
  existing and a nonexistent media and reveals nothing. Accepted, not reported as a bug.
- There is no global request body size limit: an 8 MiB JSON body is read and parsed before
  being refused with 422. Not a functional bug; a reverse-proxy or middleware limit is worth a
  coordinator decision.
- Media, projects and jobs endpoints have no rate limit (authenticated only); signed-URL
  endpoints have none either. Recorded as limits by the owning tracks.
- Control characters other than NUL (e.g. U+0007, U+202E) are accepted and stored in project
  and version names; the tests only require a literal round trip.
- No e2e/cross-*.spec.ts in this branch (backend acceptance only).
- The large upload is 3+ MiB (fast in CI); multi-GB uploads remain a manual check.
