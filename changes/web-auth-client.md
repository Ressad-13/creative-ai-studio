# web: auth-client

Branch: claude/web-auth-client
Features: ACC-001, ACC-002, ACC-003, ACC-005, ACC-006, ACC-010 (web client side only), UIX-003, UIX-010
Status proposed for each feature: IN_PROGRESS for every ACC feature (the web client is done and tested
against a browser-level mock of the agreed contract; COMPLETED needs the backend-accounts track and an
end-to-end run against the live API). Evidence:
- ACC-001 sign-up: e2e `sign-up › creates the account, signs in and opens the account page`,
  `maps email_taken to the email field`, `validates the password policy and the confirmation`;
  unit `sign-up creates the account then signs in`.
- ACC-002 sign-in/sign-out: e2e `sign-in › …` (6 tests), `sign-out clears the session even when the server
  cannot be reached`; unit `sign-out revokes the session…`, `sign-out clears everything even when the
  network call fails`.
- ACC-003 tokens: unit `shares a single in-flight refresh between concurrent callers`, `concurrent requests
  rejected with 401 trigger one refresh and are retried once`, `retries only once: a second rejection ends
  the session`, `signs out when the refresh fails with 401`, `renews an expired access token before the
  request`, `retries with the token rotated by another tab`, `follows a sign-out in another tab`;
  e2e `restores a stored session…`, `an expired stored session ends cleanly`.
- ACC-005: e2e `email verification › …` (2 tests). ACC-006: e2e `password reset › …` (3 tests).
- ACC-010: e2e `deletes the account only after an explicit confirmation`; unit `account deletion clears the
  local session`.
- UIX-003/UIX-010: every account e2e test runs on the `mobile` project (Pixel 7); 44 px targets (e2e
  `the password can be shown and hidden with a 44 px toggle`), no horizontal overflow (e2e `account pages fit
  the viewport…`); animations use the existing tokens, disabled by the global prefers-reduced-motion rule.

## Changes
- `src/types/accounts.ts`: TypeScript types of the accounts contract (AccountResponse, TokenResponse, request
  bodies, error codes, password policy 10–128). Header: "Temporary: replace with aliases of
  src/types/api.generated.ts at integration". ErrorResponse/ErrorDetail are already aliases of the generated
  types. Every other module imports account types from this file only.
- `src/services/api/client.ts`: rewritten as `createApiClient({baseUrl, timeoutMs, fetch?})` + the configured
  `apiClient` (reuses `appConfig.apiBaseUrl`, i.e. src/config/api-url.ts). JSON bodies, methods, extra headers
  (If-Match), bearer token in the Authorization header only (never in URLs, messages or logs; nothing is
  logged), timeout via AbortController, caller cancellation passed through. `ApiError` keeps `kind`
  (network | timeout | http | invalid_response) and adds `details` and `retryAfter` (Retry-After seconds or
  HTTP date). `apiGet` is kept for the health check (unchanged behavior, existing e2e tests pass).
- `src/services/auth/`: `accounts-api.ts` (raw endpoint calls), `parsers.ts` (runtime validation of
  AccountResponse/TokenResponse), `token-storage.ts` (refresh token in localStorage under the single key
  `cas.auth.refresh_token`, memory fallback when storage is blocked, cross-tab `storage` events),
  `session-manager.ts` (SessionManager: access token in memory only; proactive renewal 15 s before expiry;
  on a 401 `unauthorized` one refresh and one retry, with a single in-flight refresh shared by concurrent
  requests; a second rejection or a refresh 401 clears the session; a 401 with another code, e.g.
  `invalid_credentials` on a password change, is NOT treated as an expired token; a network failure during
  refresh keeps the session; sign-out calls DELETE /auth/sessions/current and clears everything in `finally`;
  late refresh results after a sign-out are discarded), `session.ts` (browser singleton).
- `src/hooks/use-session.ts` + `src/components/auth/session-provider.tsx` (mounted in `src/app/layout.tsx`):
  React context + `useSyncExternalStore`, exposing `status` (loading | signed_in | signed_out), `account`,
  `restoreError` and the manager's actions. Server rendering and hydration always see `loading`.
- Pages (App Router), all prerendered static: `/account/sign-in`, `/account/sign-up`, `/account/settings`
  (profile with display name edit using If-Match and version_conflict recovery, email verification
  resend, change password, sign out, delete account with password and an explicit two-step confirmation),
  `/account/reset-password` (request, or confirm with `?token=`), `/account/verify-email` (`?token=`; the
  token is only sent after the user presses "Verify my email address", so link scanners and prefetching
  cannot consume it). Token pages set `<meta name="referrer" content="no-referrer">` and read `?token=`
  inside `<Suspense>` (Cache Components). Routes are centralized in `src/modules/accounts/routes.ts`.
- `src/modules/accounts/`: `validation.ts` (email, password policy counted in characters, confirmation,
  safe same-origin `?next=` redirect), `error-messages.ts` (email_taken, invalid_credentials by context,
  too_many_attempts/too_many_requests with the Retry-After delay, version_conflict, invalid_token,
  session ended, network, timeout, 422 details mapped to fields, 5xx messages never shown),
  `use-account-form.ts` (pending state, double-submit guard, focus on the first invalid field or on the
  error alert; `useClearOnHide` clears passwords when Next.js hides a route with Activity).
- Design system (`src/components/ui`): `input.tsx`, `form-field.tsx` (label, hint, error wired with
  aria-describedby/aria-invalid), `password-input.tsx` (44 px show/hide toggle, aria-pressed), `alert.tsx`
  (role alert for errors, status otherwise, focusable), Button variants `danger`/`dangerOutline` and an
  `aria-disabled` pending style, new SVG icons (eye, eyeOff, user, mail, lock, signOut, trash).
- `src/components/auth/account-link.tsx`: "Sign in" / account name entry in the sidebar footer and the mobile
  top bar (`app-shell.tsx`), since `src/config/navigation.ts` is coordinator-only.
- Tests: `tests/unit/api-client.test.mjs`, `tests/unit/session-manager.test.mjs`,
  `tests/unit/account-validation.test.mjs`, with `tests/unit/support/register-ts-paths.mjs` (a
  `module.registerHooks` resolver for the `@/` alias and extensionless imports, so application modules can
  be imported by Node's type stripping without changing tsconfig) and `support/fake-fetch.mjs`;
  `e2e/accounts.spec.ts` with `e2e/support/mock-accounts-api.ts` (page.route mock of /api/v1/* with CORS
  headers; /health still reaches the real backend).

## Security note: refresh token in localStorage (XSS trade-off)
The access token lives in memory only. The refresh token is persisted in localStorage so a session survives
a reload and is shared by tabs; any script running on the origin could read it, so an XSS flaw would expose
it. Mitigations: the strict CSP (src/config/security-headers.ts) blocks third-party scripts and connections
to other origins, React escapes rendered text, no token is ever put in a URL or log, and the backend rotates
refresh tokens on every refresh and revokes them on sign-out. An httpOnly, SameSite cookie would remove the
exposure but needs a same-site cookie mode on the backend (the current API is bearer-only by design, CORS
without credentials); worth revisiting before production. The e2e test `signs in, keeps only the refresh
token…` checks that no access token is persisted.

## Interfaces
- Endpoints added or changed: none (client only). Consumes exactly the agreed /api/v1 accounts contract.
- Events, environment variables, migrations: none. localStorage key `cas.auth.refresh_token`.

## Tests run (commands and results)
- `npm run test:unit`: 59 tests, 59 pass (13 client, 23 session/refresh/storage, 17 validation/messages,
  6 pre-existing).
- `NEXT_PUBLIC_API_URL=https://api.ci.invalid npm run check`: typecheck, lint and build pass; the five
  account routes are prerendered static.
- `npx playwright test --trace off`: 60 passed (desktop and mobile; 21 new account tests per project plus
  the existing suites).

## Limits and manual validation needed
- The backend accounts endpoints were not available on this branch: the web client was tested against a
  browser-level mock of the agreed contract only. After integration, run a manual pass against the live API
  (sign-up, sign-in, reload, refresh after expiry, sign-out, reset and verification emails).
- `src/types/accounts.ts` must be replaced by aliases of the generated types once contracts/openapi.json
  contains the accounts schemas (one-file change); check that field names and nullability match
  (`display_name` is typed `string | null`).
- The password reset token stays in the URL of the page (single-use token; no-referrer meta).
- Retry-After is only readable cross-origin because the backend CORS config exposes it (already the case).

## Requests to the coordinator
1. `src/proxy.ts` answers 404 for every single-segment path that is not a module, so the requested URLs
   `/sign-up`, `/sign-in`, `/account`, `/reset-password`, `/verify-email` cannot exist on a track branch.
   The pages are therefore served under `/account/*` (`/account/sign-in`, `/account/sign-up`,
   `/account/settings`, `/account/reset-password`, `/account/verify-email`). Either keep these, or let the
   proxy pass a list of static routes; then change `src/modules/accounts/routes.ts` and move the page
   folders (the e2e tests use the same constants).
2. Backend-accounts track: the verification and reset emails must link to
   `<frontend>/account/verify-email?token=…` and `<frontend>/account/reset-password?token=…` (or the URLs
   chosen in point 1).
3. Navigation (`src/config/navigation.ts`): optionally add an "Account" entry (`/account/settings`, icon
   `user`) in the "system" section; the shell already shows a session-aware "Sign in"/account link.
4. Backend: for 401s caused by a wrong password on `/accounts/me/password` and `/accounts/me/deletion`, use
   the code `invalid_credentials` (not `unauthorized`), so the client does not mistake them for an expired
   access token (the client only refreshes on 401 `unauthorized` or a 401 without code).
