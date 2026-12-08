# web-accounts: settings

Branch: claude/web-accounts-settings (contains claude/backend-accounts-sessions, merged first)
Features: ACC-012, ACC-013, ACC-010 (confirmation), ACC-005 (email change), ACC-002
Status proposed for each feature:
- ACC-012 COMPLETED (web): e2e/accounts-settings.spec.ts "sessions" tests,
  e2e/accounts-settings-live.spec.ts (real API), tests/unit/accounts-settings.test.mjs.
- ACC-013 COMPLETED (web): "data export" tests (mocked and live download of the JSON file).
- ACC-010: deletion now asks for the password AND the typed phrase DELETE
  (e2e/accounts.spec.ts "deletes the account only after an explicit confirmation").
- Email change (web): "email change" tests; confirmation through the existing
  /account/verify-email page.

## Changes
- /account/settings is organized in six sections, in this order: Profile (display name),
  Email (address, verification status, resend verification, change of address with the
  current password), Password (change; states that other sessions are signed out), Sessions
  (signed-in devices with label, sign-in date and last activity, "This device" marker, sign out
  one, "Sign out everywhere else"; signing out the current device always works locally, even
  offline), Your data (download a JSON export), Danger zone (delete with password + typed
  DELETE). Every action has a pending state, a success message and a clear error message
  (rate limits state the delay); errors move focus to the field or alert; buttons are 44 px;
  layout checked without horizontal scroll on Pixel 7 and desktop.
- Files: src/modules/accounts/components/{account-view,email-section,sessions-section,
  data-section,settings-section}.tsx, src/modules/accounts/{error-messages,validation,
  settings-format}.ts, src/services/auth/{account-settings,session-manager}.ts.
- New error codes mapped: email_unchanged, session_not_found, email_taken on the verify page.
- Tests: tests/unit/accounts-settings.test.mjs (16), e2e/accounts-settings.spec.ts (9 x 2
  projects), e2e/accounts-settings-live.spec.ts (1 x 2), e2e/support/mock-account-settings.ts
  (new fixtures); e2e/accounts.spec.ts and accounts-live.spec.ts updated for the new sections.

## Interfaces
- Uses GET/DELETE /api/v1/auth/sessions[/{id}|/others], POST /api/v1/accounts/me/email-change,
  GET /api/v1/accounts/me/export (see changes/backend-accounts-sessions.md). Types aliased from
  src/types/api.generated.ts in src/services/auth/account-settings.ts. No new environment
  variable.

## Tests run (commands and results)
- npm run test:unit: 227 passed.
- NEXT_PUBLIC_API_URL=http://127.0.0.1:8701 npm run typecheck: clean. npx eslint src e2e tests: clean.
- E2E_FRONTEND_PORT=3701 NEXT_PUBLIC_API_URL=PUBLIC_API_URL=http://127.0.0.1:8701 npx playwright
  test e2e/accounts.spec.ts e2e/accounts-live.spec.ts e2e/accounts-settings.spec.ts
  e2e/accounts-settings-live.spec.ts (backend on PostgreSQL cas_l5_acc, alembic head 0004):
  66 passed (desktop + mobile).

## Limits and manual validation needed
- The email change cannot be confirmed in the live e2e test: the link only exists in the API log
  (no email provider, owner decision). Confirmation is covered by the backend tests and by the
  mocked verify-page test.
- The pending email change is shown only right after the request (the account response does
  not carry it); a reload shows the current address only.
- "Last active" is the last sign-in or token refresh (accurate to about 30 minutes).
- Not checked on a real iPhone (WebKit project not run: browser not installed here).
