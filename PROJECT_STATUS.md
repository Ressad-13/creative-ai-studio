PROJECT STATUS

Project

Name: Creative AI Studio
Repository: creative-ai-studio
Objective: Build a professional, modular, all-in-one creative platform powered by advanced media processing and AI.

Current Project Status

Overall status: phase 1 (stage 1B, shared backend services) in progress since 2026-12-06 on the integration branch claude/integration-1b (PR #1 stays unmerged, integration option B). Implemented and tested there: accounts and authentication (sign-up, sign-in, opaque bearer tokens with single-use refresh rotation, sign-out, email verification and password reset without real email sending, account deletion, rate limits and lockout), projects with an append-only operation log, multi-step undo and redo, named versions and trash, media library with chunked resumable upload, signed URLs, checksum and content checks, ranged download and image thumbnails, a database-backed job queue with a worker, Alembic migrations, and the web account, project management and media library pages using generated TypeScript types, tested against the real API. Stage 1A remains complete. No creative or AI engine is implemented; the iOS application and synchronization have not started (macOS build route and DEC-014 open points still to decide). Wave D (claude/integration-1d, 2026-12-07) adds: request body and per-user rate limits on every endpoint, upload resume after a page reload, checksum verification in the background job, automatic purges (abandoned uploads, projects trash), the first validated Photo operations and photo state (no editor yet), recent projects on the web dashboard, a Swift API client generated and tested on Linux and the native app source structure (not built: needs macOS), and licensing research for self-hosted S3, FFmpeg and HEIC (DEC-019).

Last updated: 2026-12-07 (wave D).

No production feature should be considered implemented until its code exists and its functionality has been tested.

Product Specification (2026-12-06)

The product is specified in eight documents. They describe the target product; they do not change the state of the code.

Document	Content	State
PRODUCT_REQUIREMENTS.md	Vision, users, scope, releases, requirements, economic strategy, costs, licenses, risks	Created 2026-12-06
FEATURES.md	Feature catalog with ID, platforms, priority, complexity, dependencies, phase and real status (DEC-015)	Rewritten 2026-12-06; every feature of the original specification kept
COMPETITIVE_BENCHMARK.md	Competitors from official sources consulted on 2026-12-06	Created 2026-12-06; most pages read through a search restricted to official domains (direct access blocked); figures to re-check before use
ARCHITECTURE.md	Target architecture, including multi-model AI with local and cloud execution and the target data model	Updated 2026-12-06
ROADMAP.md	7 phases, new stages 4B, 6E and 7C, releases R0 to R3	Updated 2026-12-06
TECHNICAL_DECISIONS.md	DEC-001 to DEC-018 (DEC-015, DEC-016 and DEC-018 approved; DEC-017 proposed)	Updated 2026-12-06
AI_MODELS.md	Model registry, execution environments, license inventory, AI cost model	Updated 2026-12-06
PROJECT_STATUS.md	Real state of the code (this file)	Updated 2026-12-06

Feature catalog: 503 features (P0 109, P1 201, P2 148, P3 45).

Real status of the catalog: 20 COMPLETED and 36 IN_PROGRESS on claude/integration-1d (accounts, projects, media, jobs, migrations, contract; every IN_PROGRESS feature with an iOS platform waits for the iOS application), with evidence in FEATURES.md section 26; 447 NOT_STARTED. No feature of the iOS application, of synchronization, of the studios or of AI is started. scripts/check_docs.py checks the catalog and the consistency of the eight documents.

Target Architecture (planned, not implemented)

The owner's target architecture (stated 2026-12-06) has four parts. It describes the destination of the project, not its current state:

Component	Target	Current state
Web application	Next.js	Foundation only: shell, dashboard and module status pages, connected to the backend /health endpoint. No creative feature
iOS application	Native app in Swift / SwiftUI	NOT_STARTED: no Swift code, no Xcode project in this repository
Shared backend	Python / FastAPI, used by both the web and the iOS application	Phase 1 on claude/integration-1b: accounts and authentication, projects and history, media library, job queue and worker, Alembic migrations (PostgreSQL). Object storage, real email and video/audio previews not done
Synchronization	Accounts, projects and media shared between the web and iOS applications through the backend	NOT_STARTED as a protocol; the shared accounts, projects (operation log with server sequences) and media it will use exist in the backend

This target is the official decision DEC-014 (TECHNICAL_DECISIONS.md, 2026-12-06). It is described in ARCHITECTURE.md (section 2) and planned in ROADMAP.md (phase 3: native iOS application; phase 4: multi-device synchronization). DEC-014 lists the technical incompatibilities and the open points to decide before those phases.

Status Definitions

* NOT_STARTED: No implementation has begun.
* IN_PROGRESS: Development is underway.
* IMPLEMENTED: Code has been written.
* TESTING: Implementation is undergoing verification.
* COMPLETED: Implementation and relevant tests have passed.
* BLOCKED: Progress depends on an unresolved issue.

Development Tracking

Module	Status	Notes
Repository and documentation	IN_PROGRESS	Project documentation; README has real installation and startup instructions; product specification in eight documents (2026-12-06), checked by scripts/check_docs.py
Application foundation	COMPLETED	Next.js 16.5 frontend and FastAPI backend communicating over HTTP; PostgreSQL and Redis via Docker Compose; environment configuration; error handling; Pytest and Playwright tests passing
Design system	IN_PROGRESS	Dark-theme design tokens (CSS variables) and base components (Button, Card, StatusBadge, Icon, Skeleton, ErrorState). Light theme tokens defined but not exposed; no theme switch
Dashboard	IN_PROGRESS	Entry page with module overview, foundation checklist and empty projects state. No project, media, job or model data yet (requires roadmap stage 1B, phase 2 and phase 6)
Authentication	NOT_STARTED	Secure user accounts
Project management	NOT_STARTED	Create, save and manage projects
Media library	NOT_STARTED	Import and organize media
Photo Studio	NOT_STARTED	Professional image editing
Video Studio	NOT_STARTED	Timeline-based editing
Audio Studio	NOT_STARTED	Audio processing and editing
Color Grading	NOT_STARTED	Professional color correction
Image Generation	NOT_STARTED	AI image generation
Image Transformation	NOT_STARTED	AI-powered image editing
Video Generation	NOT_STARTED	AI video generation
Image-to-Video	NOT_STARTED	Animate images with AI
AI Model Manager	NOT_STARTED	Model discovery and management
AI Creative Director	NOT_STARTED	Central AI assistant
Export Center	NOT_STARTED	Media rendering and export
Local Processing	NOT_STARTED	Browser and local engines
Backend Infrastructure	IN_PROGRESS	FastAPI app (modular: core, api, schemas, services, infrastructure), GET /health, /health/live and /health/ready with real PostgreSQL and Redis checks (cached, single flight: at most one connection per dependency per cache window), CORS (GET only, Content-Type header only), security headers, JSON errors, application factory (uvicorn --factory), Dockerfile, hash-locked Python dependencies. No database schema, migrations, auth or processing services yet
Security	IN_PROGRESS	Baseline only: secrets in server-side environment variables, explicit CORS origins, methods and headers, security headers on frontend and API responses, hash-locked Python dependencies, dependency audit in CI. No authentication, authorization, rate limiting or data protection yet
Automated Testing	IN_PROGRESS	Pytest (70 backend tests including 2 integration tests), Node unit tests (9), Playwright (18 end-to-end runs: 9 tests × desktop and mobile). CI also builds on Node.js 20.9.0 and audits dependencies (npm audit, pip-audit). GitHub Actions CI runs all of them plus the Docker build. No Vitest unit tests yet
Deployment	NOT_STARTED	Production environment
iOS application (Swift/SwiftUI)	NOT_STARTED	Native iOS client of the shared backend (target architecture). No code yet
Account, project and media synchronization	NOT_STARTED	Between the web and iOS applications through the shared backend (target architecture). Requires authentication, project persistence and the media library first
Collaboration	NOT_STARTED	Share links, roles, comments (FEATURES.md COL; ROADMAP.md stage 4B)
Automations	NOT_STARTED	Presets, batch processing, recipes (FEATURES.md AUT; ROADMAP.md stage 6E)
Plans, billing and usage	NOT_STARTED	Free plan, subscriptions, credits, StoreKit (FEATURES.md BIL; ROADMAP.md stage 7C; DEC-017 PROPOSED)

Current Milestones

Milestone 1 — Project Preparation

* [x]	Define the overall product vision.
* [x]	Define the main modules.
* [x]	Define the proposed technology stack.
* [x]	Document the architecture.
* [x]	Document the roadmap.
* [x]	Document AI model requirements.
* [x]	Document functional requirements.
* [x]	Write the product requirements, the feature catalog with IDs and priorities, and the competitive benchmark (2026-12-06).
* [ ]	Complete development rules.
* [ ]	Complete project status documentation.

Milestone 2 — Application Foundation

* [x]	Initialize the application.
* [x]	Configure Next.js and TypeScript.
* [x]	Configure Tailwind CSS.
* [x]	Establish the folder architecture.
* [ ]	Configure linting and formatting. (ESLint for the frontend, Ruff lint and format for the backend; no formatter for the frontend yet)
* [x]	Configure automated tests. (Pytest, Playwright and Node.js unit tests; Vitest not yet installed)
* [ ]	Create the shared design system. (Tokens and base components exist; to be completed in phase 2, web application, stage 2A)
* [x]	Verify the first production build.

Milestone 3 — Core Application

* [ ]	Implement dashboard. (Entry page only; no real project data)
* [x]	Implement navigation. (Responsive sidebar and mobile drawer for all registered modules)
* [ ]	Implement authentication.
* [ ]	Implement project creation.
* [ ]	Implement project persistence.
* [ ]	Implement media library.

Milestone 4 — Creative Engines

* [ ]	Implement image processing engine.
* [ ]	Implement video processing engine.
* [ ]	Implement audio processing engine.
* [ ]	Implement rendering pipeline.
* [ ]	Implement export management.

Milestone 5 — AI Infrastructure

* [ ]	Create model registry.
* [ ]	Implement model adapters.
* [ ]	Integrate local inference.
* [ ]	Integrate optional external providers.
* [ ]	Implement hardware and capability checks.
* [ ]	Implement AI task management.

Milestone 6 — Advanced AI Features

* [ ]	Image generation.
* [ ]	Image editing and transformation.
* [ ]	Image restoration.
* [ ]	Video generation.
* [ ]	Image-to-video.
* [ ]	AI-assisted audio processing.
* [ ]	Central AI Creative Director.

Milestone 7 — Quality and Deployment

* [ ]	Performance optimization.
* [ ]	Security audit.
* [ ]	Functional testing.
* [ ]	Cross-browser testing.
* [ ]	Mobile responsiveness.
* [ ]	Production deployment.

Current Development Rules

1. Never mark a feature as completed without verification.
2. Update this file whenever a milestone or module changes status.
3. Record blockers and technical decisions.
4. Never delete working functionality without authorization.
5. Keep documentation synchronized with the actual codebase.
6. Do not confuse visual prototypes with functional implementations.

Technical Decisions

Record important decisions here, including:

* Selected frameworks.
* Processing engines.
* AI model providers.
* Database technologies.
* Storage architecture.
* Deployment infrastructure.

Every decision must include its rationale when it materially affects the architecture.

Recorded decisions (2026-12-06)

* Frontend framework: Next.js 16.5 with App Router, Turbopack and Cache Components (the default configuration of create-next-app 16.5). All current routes are statically prerendered.
* Styling: Tailwind CSS 4.3. Design tokens are CSS variables in src/app/globals.css, exposed as semantic utilities, so a light theme only needs a new set of token values.
* Icons: in-house SVG set, to avoid an icon-library dependency.
* Module registry: src/config/modules.ts is the single source of truth for navigation, the dashboard and module routes. Module statuses must match PROJECT_STATUS.md.
* Zustand, TanStack Query and Radix UI (TECHNICAL_DECISIONS.md) are not installed yet. They will be added when the first feature needs them.
* Backend: FastAPI app factory with settings from pydantic-settings; layered as core / api / schemas / services / infrastructure. Operational endpoints /health, /health/live and /health/ready at the root; feature routes will use /api/v1. Run with uvicorn --factory app.main:create_app.
* Data services: PostgreSQL 17 (psycopg 3) and Redis 7 (redis-py), run with Docker Compose for development. Ports are bound to 127.0.0.1; the Postgres password comes from the git-ignored root .env.
* Frontend to backend: the browser calls the API directly (NEXT_PUBLIC_API_URL), and the backend allows explicit origins only (CORS_ORIGINS; '*' is rejected; no credentials). All calls go through src/services/api, with timeouts, typed errors and runtime response validation.
* Shared types: maintained by hand for now (src/types/health.ts mirrors backend/app/schemas/health.py). Generating them from the OpenAPI schema is a candidate for later.
* Health endpoints (technical review, finding H1): /health/live (no dependency, Docker healthcheck), /health/ready (200/503, status only) and /health (dashboard). Dependency checks are cached for HEALTH_CACHE_TTL_SECONDS (default 5 s) and concurrent requests share one in-flight check. Process uptime is no longer published.
* Python dependencies (finding M1): backend/requirements.lock and requirements-dev.lock, generated with uv from pyproject.toml, pin every package (transitive included) with SHA-256 hashes. Docker and CI install them with pip --require-hashes --no-deps; tests/test_lock_files.py checks that they still satisfy pyproject.toml.
* Unknown module paths (finding L1): src/proxy.ts answers 404 before rendering starts, as the Next.js documentation recommends for streamed routes.

Verification log

2026-12-06, Node.js 22.23.5, npm 10.9.9:
* npm install: OK, 0 vulnerabilities reported.
* npm run typecheck (next typegen + tsc --noEmit, strict): OK, 0 errors.
* npm run lint (ESLint): OK, 0 problems.
* npm run build: OK; /, /_not-found and all 11 module routes prerendered.
* Manual browser check (Playwright/Chromium, production server): dashboard and module pages render; active link marked with aria-current; mobile drawer opens, closes after navigation and closes with Escape; unknown routes show the 404 page; no console errors except the expected 404.
* No automated test suite existed at that point.

2026-12-06 (backend and communication), Python 3.13.18, Docker 29.9.3, Compose 5.7.1:
* Backend pytest: 15 passed (14 unit tests + 1 integration test against real PostgreSQL 17 and Redis 7 containers).
* Backend ruff check and ruff format --check: OK.
* Frontend typecheck, lint and production build: OK.
* Playwright end-to-end tests (npm run test:e2e): 8 passed (desktop and mobile). They cover the live /health response displayed on the dashboard, the CORS header, the "Check again" button, the error state when the connection fails (the request is aborted in the browser; no fake response), recovery, and navigation.
* Manual checks against the production build with docker compose: Connected with both checks OK; PostgreSQL container stopped → Degraded with PostgreSQL error; backend stopped → Unreachable; services restarted → Connected; frontend served from an origin not listed in CORS_ORIGINS (port 3001) → blocked by the browser's CORS policy and shown as Unreachable.
* Docker image: in this verification environment, pip inside docker build needed the sandbox proxy's CA certificate. The image was built with a temporary copy of the Dockerfile that only adds that certificate to the pip step. The committed Dockerfile was not built unmodified here.

2026-12-06 (phase 1 technical validation):
* New reproducible integration check: npm run verify:phase1 (scripts/verify-phase1.mjs). It starts FastAPI with uvicorn and builds and starts the Next.js production server with NEXT_PUBLIC_API_URL=http://127.0.0.1:8123 (deliberately not the default 8000), then drives Chromium. There are no mocks, and no response is fabricated.
* Run 1, without PostgreSQL/Redis: 13/13 passed (/health reports "degraded", not_configured).
* Run 2, with PostgreSQL 17 and Redis 7 containers: 13/13 passed (/health reports "ok", both checks ok, UI shows "Connected").
* Checks covered: B1 FastAPI starts (ready in about 0.5–0.8 s); B2 /health 200 JSON, Cache-Control no-store, fields present, status consistent with checks; B3 404 not_found and 405 method_not_allowed in JSON; B4 CORS echoes the frontend origin, refuses a foreign origin (preflight 400); F1 the configured URL is inlined in the client bundle; F2 next start serves 200; I1 the browser sends GET <NEXT_PUBLIC_API_URL>/health with Origin http://localhost:3123 and receives 200 with the CORS header; I2 the dashboard shows the status, version and environment from that response; F3 loading state (with 1.5 s browser-emulated latency: "Checking", aria-busy=true, button disabled, then settled); F4 client timeout (6 s latency, more than the 5 s timeout: "No response within 5 s."); I3 backend process stopped → retry shows "Unreachable", browser logs net::ERR_CONNECTION_REFUSED; I4 first page load with the backend stopped → "Unreachable"; I5 backend restarted → retry gets 200 and the error clears.
* Also re-run: backend pytest 15 passed (with real PostgreSQL/Redis); ruff OK; npm run check OK; Playwright e2e 8 passed against the containerized backend.
* Docker, two distinct kinds of test:
  - Standard Docker (no modification): the postgres:17-alpine and redis:7-alpine images run unmodified with docker-compose.yml and report healthy.
  - Sandbox-only build: the backend image was built from a temporary copy of the Dockerfile that adds one read-only CA mount to the pip step (BuildKit --build-context). That image ran in docker compose: container healthy, /health "ok" with both checks ok, e2e 8 passed. The committed Dockerfile was not modified, and no certificate verification was disabled.
  - Not executed in the sandbox: a build from the unmodified Dockerfile with plain docker compose build. It was executed later in GitHub Actions CI and passed (see the continuous integration entry below).
* TLS diagnosis: this sandbox routes outbound HTTPS through an egress gateway that re-terminates TLS with its own CA ("sandbox-egress-gateway-production Egress Gateway CA"). The host trust store contains that CA; the python:3.13-slim trust store does not. An unmodified python:3.13-slim container fails with "certificate verify failed: self-signed certificate in certificate chain" on https://pypi.org, without any project file involved. The same container succeeds, with verification still on, when the sandbox CA bundle is mounted read-only (SSL_CERT_FILE). The failure is caused by the environment, not by the Dockerfile.

2026-12-06 (continuous integration):
* Added .github/workflows/ci.yml (jobs: frontend, backend, integration). It is validated with actionlint 1.7.12.
* Local replay of every workflow step in a fresh clone: frontend and backend jobs pass. The integration job's "docker compose build --pull" fails in this sandbox with CERTIFICATE_VERIFY_FAILED (the TLS interception described above), as expected. With a sandbox-only image (CA mount) instead, the remaining steps pass: endpoint checks 10/10, pytest integration 1 passed, e2e 8 passed, verify:phase1 13/13.
* The replay also found a local pitfall: a Postgres volume kept from an earlier run keeps its original password, so a new POSTGRES_PASSWORD gives database=error. CI is not affected, because volumes are fresh on each run. The README now documents docker compose down -v.
* Observed on GitHub-hosted runners (ubuntu-24.04), PR #1, head 0337d44, 2026-12-06: all three check runs completed with conclusion "success". Backend 15:46:51→15:47:07Z; frontend 15:46:51→15:47:27Z; integration 15:47:28→15:49:43Z. No step uses continue-on-error, so the success of the integration job means that every step passed, including docker compose build --pull from the unmodified Dockerfile. The same three jobs passed again on 7f6bfe9 (documentation-only commit). The current results are in the PR #1 checks. Read through the GitHub check-runs API; per-step logs could not be read from this session, because the Actions API is blocked by its proxy.

2026-12-06 (technical review fixes: H1, M1, M2, L1, L2, L3, L8, L9), local verification:
* H1 reproduced on the real stack (PostgreSQL 17.12, max_connections 100) with the pre-fix backend image (9f4bb2a): 3 bursts of 200 concurrent GET /health gave 141/140/149 ok and 59/60/51 errors, and PostgreSQL logged "FATAL: sorry, too many clients already" 171 times. Fixed image, same bursts: 200/200 ok each time, with the cache disabled (HEALTH_CACHE_TTL_SECONDS=0, single flight only, peak 1 backend connection) and with the default 5 s cache (no new connection during the bursts); no "too many clients" error.
* New regression tests, each confirmed to fail on the pre-fix code: tests/test_health_cache.py (7 tests: shared check under 200 concurrent requests, single flight with TTL 0, TTL expiry, cancelled caller, liveness never touches dependencies, readiness 200/503 with status only); test_integration.py, 200 concurrent requests against real PostgreSQL with TTL 0; test_cors.py, preflights for POST/PUT/PATCH/DELETE refused; test_check_backend_endpoints_script.py, HTML 404/405 bodies reported as FAIL instead of crashing; e2e, an HTML 502 from a real local HTTP server is reported as "HTTP 502" (it was "non-JSON response"), and an unknown page returns 404 on the first request (it returned 200).
* Backend pytest: 29 unit tests passed, plus 2 integration tests passed against real PostgreSQL and Redis containers; also passed in a fresh virtual environment installed only from requirements-dev.lock. Ruff check and format: OK. pip check: OK.
* npm run check: OK. Playwright e2e: 12 passed (dev server, and again against the containerized backend). npm run verify:phase1: 14/14 with PostgreSQL and Redis (B5 ready 200) and 14/14 without them (B5 ready 503). scripts/check_backend_endpoints.py --concurrency 200 against the Compose stack: 14/14.
* Production server (next start): /nope2 → 404 on the first and second request; /photo-studio, / and /icon.svg → 200; /a/b → 404.
* Docker: in this sandbox the unmodified Dockerfile still fails at pip with CERTIFICATE_VERIFY_FAILED (TLS interception, see above). The sandbox-only image (temporary Dockerfile copy with a read-only CA mount for pip; verification on) installs from the hash-locked file, runs healthy in Compose with the healthcheck on /health/live, and passed every check above.
* L3: verify-phase1.mjs no longer uses import.meta.dirname (Node >= 20.11); it uses fileURLToPath, available in every Node version allowed by "engines" (>= 20.9). Executed with Node 22.23.5 only; not executed on Node 20.9 in this session.
* GitHub Actions CI, PR #1, head 05df57b (run 47676479738), 2026-12-06: all three check runs completed with conclusion "success". Backend 17:00:48→17:01:08Z (hash-verified install from requirements-dev.lock, Ruff, unit tests including the lock file checks); frontend 17:00:48→17:01:19Z; integration 17:01:21→17:03:26Z (docker compose build --pull from the committed Dockerfile with the hash-locked install, healthcheck on /health/live, endpoint checks including 200 concurrent /health requests, pytest integration including the PostgreSQL concurrency test, e2e, verify:phase1). Read through the check-runs API; per-step logs could not be read from this session.

2026-12-06 (finalization: review findings L4, L5, L6, L7, L10, L11), local verification:
* L4: a production build without NEXT_PUBLIC_API_URL now fails ("NEXT_PUBLIC_API_URL must be set for a production build"); before, it silently used http://localhost:8000. With NEXT_PUBLIC_API_URL=https://api.example.test, the client bundle contains that URL and no "localhost:8000" (the only remaining occurrences are server-side source maps, which are not executed or served). Covered by tests/unit/api-url.test.mjs, verify:phase1 F0 and F1, and a CI step.
* L5: frontend responses (pages, 404, static files) carry Content-Security-Policy (connect-src limited to the app and the backend origin), nosniff, X-Frame-Options DENY, Referrer-Policy, Permissions-Policy, Cross-Origin-Opener-Policy; X-Powered-By is gone. Checked with curl on next start, in e2e/security-headers.spec.ts (including a real CSP violation for a script from another origin and no violation during normal use) and in verify:phase1 F5 and I2. API responses, errors and 500 included, carry nosniff, DENY, no-referrer and a strict CSP (tests/test_security_headers.py, check_backend_endpoints.py).
* L6: settings live in app.state (app/api/deps.py) instead of dependency_overrides (tests/test_app_factory.py).
* L7: app.main no longer builds the app at import; uvicorn runs with --factory app.main:create_app (Dockerfile, Playwright, verify:phase1), and `uvicorn app.main:app` still works through a lazy module attribute (tests/test_app_factory.py).
* CORS: Authorization removed from the allowed headers (no route uses it); preflights for DELETE and for Authorization are refused (tests/test_cors.py, check_backend_endpoints.py).
* L10: .github/dependabot.yml (npm, pip, GitHub Actions, backend Docker image); CI job dependency-audit (npm audit --audit-level=high; pip-audit 2.10.1 from a hash-locked file, on the three Python lock files). Locally: npm audit 0 vulnerabilities; pip-audit "No known vulnerabilities found" on each lock file.
* L3 reserve: new CI job node-minimum runs npm ci, verify-phase1.mjs --self-check and a production build on Node.js 20.9.0.
* L11: CHANGELOG.md added. The trailing-dot file names were renamed afterwards with the owner's approval: DEVELOPMENT_RULES.md. → DEVELOPMENT_RULES.md and PROJECT_STATUS.md. → PROJECT_STATUS.md (commit 56a944e, 100% rename, content unchanged; GitHub Actions run 47684235565, all five jobs successful). Not changed: the PR branch name (claude/…, imposed by the development environment, instead of feature/… as in CONTRIBUTING.md).
* Backend tests that are new in this step, run against the previous app code: 10 failed there (factory, per-instance settings, security headers, Authorization preflight); all pass now.
* Results: backend pytest 45 passed (43 unit + 2 integration against real PostgreSQL 17 and Redis 7); Ruff OK; npm run test:unit 9 passed; npm run check OK; Playwright e2e 18 passed (dev server, and against the containerized backend); check_backend_endpoints.py --concurrency 200: 16/16; verify:phase1 16/16 with and without PostgreSQL/Redis. Docker: sandbox-only image (CA mount, verification on) healthy in Compose with uvicorn --factory and the /health/live healthcheck.
* GitHub Actions CI, PR #1, head 8bbf00e (run 47679322998), 2026-12-06: all five check runs completed with conclusion "success": frontend (unit tests, check with a placeholder NEXT_PUBLIC_API_URL, no localhost in the client bundle), node-minimum (npm ci, verify-phase1.mjs --self-check and production build on Node.js 20.9.0, which resolves the L3 reserve), backend, dependency-audit (npm audit, pip-audit on the three lock files) and integration (standard Docker build from the committed Dockerfile, uvicorn --factory, endpoint checks with security headers and 200 concurrent requests, pytest integration, e2e, verify:phase1). Read through the check-runs API.

2026-12-06 (product specification, documentation only):
* Created PRODUCT_REQUIREMENTS.md and COMPETITIVE_BENCHMARK.md; rewrote FEATURES.md as a catalog of 503 features; updated ARCHITECTURE.md, ROADMAP.md, TECHNICAL_DECISIONS.md (DEC-015 to DEC-018) and AI_MODELS.md. No application code changed.
* Every line of the previous FEATURES.md is kept in the new catalog (checked by comparing both versions line by line; only the section headings changed).
* New check: python3 scripts/check_docs.py (catalog structure, unique IDs, dependencies, phases defined in ROADMAP.md, evidence for COMPLETED and IN_PROGRESS rows, decision references, feature ID references, totals quoted in the other documents, dated sources in the benchmark). Results are in the PR #1 description.
* Benchmark limitation: direct access to most vendor sites was blocked in the documentation environment; their official pages were read through a web search restricted to their domains. developer.apple.com and github.com pages were read directly.

2026-12-06 (phase 0 of the parallelization plan: preparation only, no product feature):
* API contract: backend/scripts/export_openapi.py exports contracts/openapi.json from the FastAPI code with fixed settings; backend/tests/test_openapi_contract.py fails on drift. Response models extend app.schemas.base.ResponseModel (fields always returned are required in the contract; no behavior change).
* TypeScript types generated from the contract: openapi-typescript 7.13.0 (MIT, devDependency pinned exactly, 0 vulnerabilities reported by npm audit), npm run api:types and api:types:check (CI job Frontend). src/types/health.ts now derives its types from src/types/api.generated.ts; runtime validation unchanged.
* Backend routes are discovered automatically from app/api/routes (backend/app/api/router.py); backend/scripts/new_module.py creates the files of a new module and its first test. Tests: test_route_discovery.py, test_new_module_script.py.
* Parallel development rules: PARALLEL_DEVELOPMENT.md, .github/tracks.json (tracks backend-accounts, backend-media, backend-projects, web and quality planned; ios blocked), scripts/check_scope.py and the CI job Scope (pull requests only), changes/ (change notes), .github/pull_request_template.md, a section in AGENTS.md. No track branch has been created.
* API_CONTRACTS.md: current contract and error format (implemented), conventions, shared interface, resources, data and operation model v0 (PROPOSED, not implemented).
* CI: pull requests to claude/** branches also run the CI; all jobs stay on standard ubuntu-24.04 runners, free for this public repository. No macOS job.
* Dependency licenses (inventory of the installed packages, 2026-12-06): 463 npm packages and 29 Python distributions, all open source, none with a paid tier. Licenses outside the permissive group, used unmodified: LGPL-3.0 (sharp's libvips binaries, psycopg), MPL-2.0 (lightningcss, axe-core), CC-BY-4.0 (caniuse-lite data). Compatible with the project as used (dynamic linking, no modification); to be kept in the license inventory before any distribution.
* On-device AI models (2026-12-24): @huggingface/transformers 4.3.2 (Apache-2.0) with onnxruntime-web (MIT), engine files served by the app itself (scripts/copy-ort.mjs, public/ort/<version>/), never by a CDN. Models, downloaded by the user from Hugging Face into the browser cache, free: Xenova/modnet (Apache-2.0, background removal), Xenova/whisper-tiny (Apache-2.0; Whisper weights MIT, automatic subtitles), Xenova/swin2SR-classical-sr-x2-64 (Apache-2.0, upscaling ×2). briaai/RMBG-1.4 left out: its licence ("other") forbids commercial use. Video generation stays blocked: no free model runs on a phone and hosted video models are paid.

Known Blockers

* No open blocker. The standard Docker build, which cannot run in the development sandbox (TLS interception), was verified in GitHub Actions CI (PR #1, 2026-12-06).

Stage 1A (formerly phase 1) known limitations

* No database schema or migrations yet; only connectivity is verified. A migration tool will be chosen in stage 1B with the first persisted data.
* The frontend is not containerized; it runs with npm.
* The health endpoints are not rate-limited and need no authentication. The connection storm is fixed, but a rate-limiting proxy is still needed before any public exposure.
* Base images (python:3.13-slim, postgres:17-alpine, redis:7-alpine) are pinned by tag, not by digest. Dependabot (configured, active after the merge) covers the backend base image but not the Compose images.
* The frontend CSP keeps 'unsafe-inline' in script-src (inline hydration scripts of prerendered pages). Strict-Transport-Security must be set by the HTTPS reverse proxy.
* No Vitest unit tests yet. CI: GitHub Actions (.github/workflows/ci.yml).
* The light theme is defined in tokens but not exposed.

Next Priority

1. Review and merge PR #1 (requires the owner's decision).
2. Owner decisions listed in PARALLEL_DEVELOPMENT.md section 9 (integration option, first track branches, pytest-cov, iOS build route without cost, DEC-014 open points 3, 6, 8 and 10, DEC-005, free GitHub security features).
3. Then stage 1B (shared backend services: accounts, projects, media storage) and phase 2 (web application, starting with the design system and dashboard), as in the revised ROADMAP.md. Phase 3 (native iOS application) can start in parallel once stage 1B is done.

The actual implementation status must always take precedence over this planned roadmap.
