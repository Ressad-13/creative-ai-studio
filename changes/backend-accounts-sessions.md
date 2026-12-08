# backend-accounts: sessions

Branch: claude/backend-accounts-sessions
Features: ACC-012, ACC-013, ACC-003, ACC-005 (email change), ACC-011 (profile part only)
Status proposed for each feature:
- ACC-012 COMPLETED (API; web screen in claude/web-accounts-settings): tests/test_accounts_sessions.py
  (test_list_sessions_shows_metadata_only, test_revoke_one_session,
  test_a_user_cannot_revoke_another_users_session, test_sign_out_everywhere_else,
  test_list_hides_ended_sessions_and_other_users) and the authorization matrix
  (test_another_users_ids_answer_404_everywhere now covers DELETE /auth/sessions/{session_id}).
- ACC-013 COMPLETED (API, metadata only): tests/test_accounts_export.py.
- ACC-003: password change revokes the other sessions (already the case; now asserted in
  test_password_change_revokes_the_other_sessions).
- Email change: tests/test_accounts_email_change.py (12 tests).
- ACC-011 IN_PROGRESS: display name only (preferred language/time zone would need columns on
  users, coordinator-owned; not done).

## Changes
- Active sessions (services/accounts_sessions.py, routes/auth.py, schemas/auth.py):
  list (live sessions only: not revoked, refresh token not expired; current first), revoke one
  (any of mine, including the current one), revoke all the others. Every query is scoped by
  user_id; another user's session answers 404 session_not_found like an unknown id. Responses
  carry id, device_label (derived from the User-Agent: "Safari on iPhone", "Chrome on
  Windows", "Creative AI Studio app on iPhone"...), user_agent, created_at, last_used_at,
  current. Never a token or hash. change_password now reuses revoke_other_sessions.
- Email change (services/accounts.py, accounts_email.py, models/accounts.py):
  POST /me/email-change checks the current password (shared per-user password-check limiter),
  then issues a single-use, 24 h email_change token (only its SHA-256 is stored, with the
  requested new_email) and sends the link to the NEW address (logged locally, like the other
  emails). If another account uses the address, no token is created and that address gets a
  notice without link; the answer is identical (202 with new_email and expires_at), so the
  endpoint reveals nothing sign-up does not already reveal. A new request replaces the previous
  link. Confirmation reuses POST /accounts/email-verification (same public, rate-limited
  endpoint and /account/verify-email link): the address switches, is marked verified, the
  version increments, pending verification and password-reset links (sent to the old address)
  are cancelled and the old address gets a notice (sent after commit). If the address was
  taken meanwhile: 409 email_taken and the token is spent.
- Token checks: tokens are looked up by SHA-256 hash (no clear-text comparison);
  consume_account_token now accepts several purposes and returns the record.
- Data export (services/accounts_export.py, schemas/accounts_export.py): GET /me/export returns
  {format, format_version, exported_at, account, sessions (incl. revoked, without tokens),
  projects (with versions and operation_count), media (metadata, no storage key), generations
  (prompt, parameters, engine, job status)}; Content-Disposition attachment, Cache-Control
  no-store; only rows owned by the caller.

## Interfaces
- Endpoints added (contracts/openapi.json and src/types/api.generated.ts regenerated):
  - GET /api/v1/auth/sessions -> 200 SessionList {items: SessionResponse[]}; 401.
  - DELETE /api/v1/auth/sessions/others -> 200 SessionsRevoked {revoked}; 401; 429 (20/15 min/IP).
  - DELETE /api/v1/auth/sessions/{session_id} -> 204; 401; 404 session_not_found;
    429 (30/15 min/user).
  - POST /api/v1/accounts/me/email-change {new_email, current_password} -> 202
    EmailChangeResponse {new_email, expires_at}; 401 invalid_credentials; 422 email_unchanged /
    validation_error; 429 too_many_attempts (password checks) or too_many_requests
    (5/hour/user, 20/15 min/IP).
  - GET /api/v1/accounts/me/export -> 200 AccountExport; 401; 429 (5/hour/user).
- Changed: POST /api/v1/accounts/email-verification also confirms email-change tokens; may
  answer 409 email_taken.
- Email kinds: email_change, email_change_unavailable, email_changed_notice.
- Migration: 0004_account_email_change (account_tokens.new_email VARCHAR(320) NULL), chained to
  0003. Environment variables: none.

## Tests run (commands and results)
- TEST_POSTGRES_URL=postgresql+psycopg://cas@localhost:55432/cas_l5_acc pytest
  test_accounts_sessions, test_accounts_email_change, test_accounts_export, test_accounts_api,
  test_accounts_passwords, test_auth_api, test_auth_core, test_openapi_contract,
  test_openapi_errors, test_security_authorization, test_security_rate_limits,
  test_route_discovery, test_migrations: 196 passed (33 new).
- ruff check . and ruff format --check .: clean. npm run api:types:check: up to date.
  scripts/check_docs.py: OK.

## Limits and manual validation needed
- last_used_at is updated at sign-in and at each token refresh (core/auth.py does not touch the
  session on every request), so it is accurate to about one access-token lifetime.
- The device label is a heuristic on the User-Agent; the raw User-Agent is returned too.
- No email is actually sent (owner decision); the links are in the API log in development.
- No pending-change indicator in AccountResponse (the request response carries it); no
  cancellation endpoint (a new request replaces the link; the link simply expires).
- Export is synchronous and unpaginated (fine for current volumes; a background job would be
  needed for very large libraries). Media file contents are downloaded from the media API.
- Preferred language / time zone not added (would need users columns, coordinator-owned).

## Requests to the coordinator
- Coordinator-only / out-of-track files in this branch (kept minimal):
  backend/migrations/versions/0004_account_email_change.py (one nullable column) and
  backend/tests/test_security_authorization.py (make_resources now returns the owner's
  session_id so the 404 matrix covers DELETE /auth/sessions/{session_id}).
