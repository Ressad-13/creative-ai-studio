# backend-accounts: auth

Branch: claude/backend-accounts-auth
Features: ACC-001, ACC-002, ACC-003, ACC-005, ACC-006, ACC-010, ACC-014, ACC-015 (basis)
Status proposed for each feature:
- ACC-001 COMPLETED (API): test_complete_account_flow, test_sign_up_*.
- ACC-002 COMPLETED (API; web and iOS screens belong to other tracks): test_complete_account_flow,
  test_sign_in_returns_tokens_and_account, test_sign_out_revokes_only_the_current_session.
- ACC-003 COMPLETED (API): test_refresh_errors, test_refresh_invalidates_the_previous_access_token,
  test_complete_account_flow (old refresh token refused, sessions revoked on password change).
- ACC-005 COMPLETED (API; no real email delivery, see limits): test_email_verification_*,
  test_resend_verification_email*.
- ACC-006 COMPLETED (API; no real email delivery): test_password_reset_*,
  test_a_new_reset_link_replaces_the_previous_one.
- ACC-010 COMPLETED (API): test_complete_account_flow (every row gone, tokens refused),
  test_delete_account_errors, test_delete_account_keeps_other_users.
- ACC-014 COMPLETED: test_sign_in_is_rate_limited_per_ip,
  test_sign_in_locks_an_email_after_repeated_failures, test_unknown_emails_are_locked_too,
  test_password_checks_of_a_signed_in_user_are_limited, and the other *_rate_limited tests.
- ACC-015 IN_PROGRESS: basis only (every account endpoint acts on the caller's own account;
  resource ownership belongs to the resource tracks).

## Changes
- Models (backend/app/models/accounts.py): password_credentials (user_id PK/FK CASCADE,
  password_hash, updated_at) and account_tokens (single-use tokens for email verification and
  password reset: SHA-256 hash, purpose, created_at, expires_at, used_at; FK CASCADE).
- Password hashing (services/accounts_passwords.py): hashlib.scrypt n=2**15, r=8, p=1, 16-byte
  salt, 32-byte key, stored as "scrypt$n$r$p$salt$hash", checked with hmac.compare_digest
  (about 70 ms per hash). Unknown users are checked against a dummy hash (same timing).
  Hashes with other parameters are re-hashed at the next successful sign-in. Cheaper
  parameters exist only through PasswordHasher.insecure_for_tests(), set explicitly on
  app.state.password_hasher; such a hasher raises when APP_ENV=production.
- Email (services/accounts_email.py): EmailSender interface (one method, send), a
  LoggingEmailSender (default; logs recipient, kind and subject; the body with the link is
  logged only in development) and a MemoryOutbox for tests. Links: <web app>/verify-email?token=
  and <web app>/reset-password?token=, where the web app is the first CORS origin.
- Services: accounts.py (sign-up, profile with If-Match, password change, deletion, email
  verification, single-use tokens), auth.py (sign-in with per-email lockout, refresh, password
  reset), accounts_context.py (app.state dependencies for the hasher and the email sender).
  Sessions and tokens reuse app/core/auth.py (issue_session, rotate_refresh_token,
  revoke_session, revoke_all_sessions, normalize_email).
- Schemas: schemas/accounts.py, schemas/auth.py. Routes: api/routes/accounts.py, api/routes/auth.py.
- Behavior details: issuing a new verification or reset token invalidates the previous unused
  one of the same purpose; a completed password reset also marks the email as verified (the
  link proved ownership) and increments the version; email verification increments the
  version; PATCH without a field changes nothing; GET and PATCH /accounts/me return
  ETag: "<version>"; If-Match accepts 3, "3" or W/"3" (anything else: 422).

## Interfaces
- Endpoints added (contracts/openapi.json and src/types/api.generated.ts regenerated):
  - POST /api/v1/accounts -> 201 AccountResponse; 409 email_taken; 422; 429 (10/hour/IP).
  - GET /api/v1/accounts/me -> AccountResponse; PATCH /api/v1/accounts/me {display_name},
    If-Match -> AccountResponse; 409 version_conflict (with current_version).
  - POST /api/v1/accounts/me/password -> 204; other sessions revoked; 401 invalid_credentials;
    429 too_many_attempts (10 password checks per user per 15 min, shared with deletion).
  - POST /api/v1/accounts/me/deletion {password} -> 204; 401 invalid_credentials; 429.
  - POST /api/v1/accounts/me/verification-email -> 204 (no email if already verified);
    429 (5/hour/user, 10/hour/IP).
  - POST /api/v1/accounts/email-verification {token} -> 204; 400 invalid_token (24 h, single use).
  - POST /api/v1/auth/sessions {email, password} -> 201 TokenResponse; 401 invalid_credentials;
    429 too_many_requests (20/min/IP); 429 too_many_attempts (10 attempts per email per 15 min).
  - POST /api/v1/auth/refresh {refresh_token} -> 200 TokenResponse; 401 invalid_refresh_token.
  - DELETE /api/v1/auth/sessions/current -> 204.
  - POST /api/v1/auth/password-reset {email} -> 202 always (at most 3 emails per address per
    hour; 10 requests/hour/IP). POST /api/v1/auth/password-reset/confirm {token, new_password}
    -> 204, every session revoked; 400 invalid_token (1 h, single use).
- AccountResponse: id, email, display_name, email_verified, created_at, version.
  TokenResponse: access_token, token_type ("bearer"), access_expires_at, refresh_token,
  refresh_expires_at, account.
- New tables: password_credentials, account_tokens (migration needed, see requests).
- Environment variables: none. app.state attributes (optional): password_hasher,
  accounts_email_sender.

## Tests run (commands and results)
- cd backend && .venv/bin/ruff check . && .venv/bin/ruff format --check . : all checks passed.
- .venv/bin/pytest -q -m "not integration" (SQLite): 159 passed, 1 failed
  (tests/test_migrations.py: expected until the coordinator generates the migration).
- TEST_POSTGRES_URL=postgresql://cas@127.0.0.1:55432/cas_accounts .venv/bin/pytest -q -m
  "not integration": 159 passed, 1 failed (same migration test).
- The 72 tests of this track (test_accounts_api.py, test_auth_api.py,
  test_accounts_passwords.py) pass on SQLite and PostgreSQL.
- Migration check in a scratch copy (not committed): alembic revision --autogenerate created
  account_tokens and password_credentials; tests/test_migrations.py then passed on SQLite and
  PostgreSQL.
- npm run api:types:check: up to date.

## Limits and manual validation needed
- No email is actually sent (a provider is an owner decision): in development the link is in
  the API log; in production nobody receives verification or reset links until a provider is
  plugged in through EmailSender.
- The per-email lockout uses the shared limiter, which can only count: every sign-in attempt
  for an address counts (successful ones too), and the address is checked before the password.
  An attacker can therefore lock a known address for 15 minutes (inherent to email lockout).
- The in-memory limiter is per process; production needs REDIS_URL for shared limits.
- Rate-limit counters are hit before body validation, so invalid requests count as well.
- Email syntax check is pragmatic (no quoted local parts, IP literals or internationalized
  domains in Unicode form).
- No email change, session list (ACC-012), Sign in with Apple (ACC-007) or MFA (ACC-009).

## Requests to the coordinator
- Generate the Alembic migration for password_credentials and account_tokens
  (alembic revision --autogenerate; verified in a scratch copy, see above).
- Optional: a WEB_APP_URL setting for email links (today the first CORS origin is used, see
  app/services/accounts_context.py web_app_url).
- Optional: a read-only "peek" on the rate limiter (count without incrementing) so the
  per-email lockout can count only failed attempts.
- Optional: create app.state.password_hasher and app.state.accounts_email_sender in create_app
  (today created on first use) and a conftest fixture installing the test hasher and outbox
  (today in tests/test_accounts_support.py, imported by the track's tests with ruff F811 off).
