# Changelog

All notable changes to Creative AI Studio are recorded here (ROADMAP.md: "Maintain a changelog").
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow [Semantic Versioning](https://semver.org/) once releases begin.

## [Unreleased]

### Added (phase 1 wave D, branch `claude/integration-1d`, not yet merged)
- Limits (owner decision D6): request bodies above 1 MiB answer 413 `request_too_large` before being read; configurable chunk size; per-user rate limits on every projects, media and jobs endpoint (per IP on signed URLs); `RATE_LIMIT_MULTIPLIER` for tests only (refused in production).
- Media: `?status=` filter, resume after a page reload (web), SHA-256 verified by the processing job instead of the request, `media.error`, purge of abandoned uploads, worker maintenance hooks.
- Projects: automatic trash purge after 30 days, first Photo operation types (`photo.source`, `photo.adjust`, `photo.crop`, `photo.rotate`, `photo.flip`) and `GET /api/v1/projects/{id}/photo-state`.
- Web: recent projects with thumbnails on the dashboard, media section on project pages, 413 and 429 messages, one SVG icon set.
- iOS preparation (owner decision D4): Swift API client generated from the contract and native app core, built and tested on Linux (`ios/`, CI job `swift-client`); SwiftUI views not built (needs macOS).
- Quality: WebKit (iPhone) end-to-end run in CI, 3 GiB upload load test with connection cuts, browser large-upload tests, per-user rate limit and body limit matrices.
- Research notes (`docs/research/`): self-hosted S3-compatible storage, FFmpeg and HEIC licensing, native API needs; decision record DEC-019.

### Fixed (wave D)
- A version restore landing on the state of an undo no longer keeps redo available.
- A flaky signed-URL tampering test.

### Added (phase 1, branch `claude/integration-1b`, not yet merged)
- Accounts and authentication API (`/api/v1/accounts`, `/api/v1/auth`): sign-up, sign-in, opaque bearer tokens stored hashed, single-use refresh rotation, sign-out of one or all sessions, profile update, password change (scrypt), email verification and password reset (emails logged only, no provider), account deletion with cascade, per-IP rate limits and per-address lockout counting failures only.
- Projects API (`/api/v1/projects`): create, rename with `If-Match`, duplicate, trash, restore, permanent deletion; append-only operation log with server sequences, idempotency and optimistic concurrency; multi-step undo and redo; named versions and restore.
- Media API (`/api/v1/media`, `/api/v1/jobs`): chunked resumable upload, HMAC-signed expiring URLs, SHA-256 and magic-byte checks, ranged download, image thumbnails (Pillow), local filesystem storage; database-backed job queue with progress, cancellation, retries and leases, worker `python -m app.workers.jobs` (Compose service `worker`).
- Shared backend foundation: SQLAlchemy 2.1, Alembic 1.20 migrations (`alembic upgrade head`, Compose service `migrate`), shared dependencies (`CurrentUser`, `DbSession`, `rate_limit`), `ErrorResponse` in the contract, tests on SQLite and PostgreSQL.
- Web account pages (`/account/*`) with an API client and session management built on the generated types; live end-to-end test against the real API.
- Web project management (`/project-management`): list, trash, create, rename with conflict recovery, duplicate, history with undo and redo, named versions.
- Web media library (`/media-library`): resumable chunked upload with SHA-256, pause, resume, retry and cancel, thumbnails, metadata, download and deletion.
- Stage 1B acceptance test, authorization matrix built from the OpenAPI document, hostile input and rate limit tests.

### Fixed (phase 1, branch `claude/integration-1b`)
- Account deletion now removes the user's stored files.
- A NUL character in a request body answers 422 instead of a PostgreSQL error; a huge `after_sequence` or operations cursor answers 422 instead of 500.
- The worker process loads every model, so media jobs no longer fail outside the API process.
- Successful sign-ins no longer count toward the per-address lockout.

Roadmap stage 1A (project foundation, formerly phase 1), pull request #1. No creative or AI engine is implemented yet.

### Added
- Phase 0 of the parallelization plan (preparation, no product feature): API contract exported to `contracts/openapi.json` with a drift test; TypeScript types generated with openapi-typescript 7.13.0 (`npm run api:types`, `npm run api:types:check` in CI); automatic registration of backend route modules and `backend/scripts/new_module.py`; parallel development rules (`PARALLEL_DEVELOPMENT.md`, `.github/tracks.json`, `scripts/check_scope.py`, CI job `scope`, `changes/`, pull request template); `API_CONTRACTS.md` (current contract and proposed v0 conventions and resources). CI also runs on pull requests to `claude/**` branches, on standard runners only. CLD-001 and CLD-002 are now IN_PROGRESS in `FEATURES.md` (contract and TypeScript types exist; no `/api/v1` endpoint and no Swift client yet).
- Product specification (documentation only, 2026-12-06): `PRODUCT_REQUIREMENTS.md`, `COMPETITIVE_BENCHMARK.md` and a feature catalog in `FEATURES.md` (503 features with ID, platforms, priority, complexity, dependencies, roadmap stage and real status; every feature of the previous specification kept). `scripts/check_docs.py` checks the catalog and the consistency of the specification documents; it runs in the CI backend job.
- Decisions DEC-015 (feature catalog), DEC-016 (multi-model AI, local and cloud), DEC-017 (economic model, proposed) and DEC-018 (license compliance). ROADMAP.md stages 4B (collaboration), 6E (automations) and 7C (plans and billing), and releases R0 to R3.
- Next.js 16.5 frontend (App Router, strict TypeScript, Tailwind CSS 4): responsive application shell, dashboard, a status page for each planned module, design tokens, loading, error and 404 pages.
- FastAPI backend with environment-based settings, JSON errors and an application factory (`uvicorn --factory app.main:create_app`).
- Health endpoints: `/health` (dashboard report), `/health/live` (liveness, Docker healthcheck) and `/health/ready` (readiness, 200 or 503), with real PostgreSQL and Redis checks.
- Real frontend-to-backend communication: the dashboard calls `/health` from the browser, with loading, timeout and error states.
- Docker Compose for PostgreSQL 17, Redis 7 and the backend; non-root backend image.
- Hash-locked Python dependencies (`backend/requirements*.lock`).
- Security headers on frontend responses (Content-Security-Policy, `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) and on API responses.
- Tests: pytest (unit and integration), Node unit tests, Playwright end-to-end tests (desktop and mobile), `npm run verify:phase1`, `scripts/check_backend_endpoints.py`.
- GitHub Actions CI: frontend, minimum Node.js version, backend, dependency audit (npm audit, pip-audit) and integration jobs; Dependabot configuration.

### Changed
- Architecture decision DEC-014: the product is developed as two complementary applications, a native iOS application (Swift/SwiftUI) and a web application (Next.js), with a shared FastAPI backend and synchronization of accounts, projects and media. ARCHITECTURE.md, ROADMAP.md (reorganized from 12 into 7 phases, every former task kept) and TECHNICAL_DECISIONS.md updated. Documentation only: the iOS application and synchronization are not implemented.
- Module roadmap phases shown in the interface follow the new roadmap numbering.
- Renamed `DEVELOPMENT_RULES.md.` to `DEVELOPMENT_RULES.md` and `PROJECT_STATUS.md.` to `PROJECT_STATUS.md` (content unchanged). Windows file systems drop a trailing dot from file names, so these files were not handled reliably on Windows.

### Security
- Dependency checks are cached and run once at a time, so `/health` can no longer exhaust PostgreSQL connections.
- CORS allows explicit origins only, the GET method and the `Content-Type` header.
- A production frontend build fails when `NEXT_PUBLIC_API_URL` is missing, instead of pointing browsers at `localhost`.
- The frontend no longer sends `X-Powered-By`; the API no longer publishes its process uptime.
