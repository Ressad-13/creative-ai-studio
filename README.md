# creative-ai-studio
Professional AI-powered photo editing, video creation, generation and post-production platform.

> **Current state:** roadmap stage 1A (project foundation) is complete. The target product is a native iOS application and a web application sharing one backend (ARCHITECTURE.md, DEC-014); only the web and backend foundations exist, and the iOS application has not started. The Next.js frontend talks to a FastAPI backend over real HTTP, and the backend checks PostgreSQL and Redis. **No creative or AI engine is implemented yet.** Every module page only describes its planned scope. See [PROJECT_STATUS.md](PROJECT_STATUS.md) for the verified status.

## Requirements

- Node.js **20.9 or later** (verified with Node.js 22.23)
- npm 10 or later
- Python **3.12 or later** (verified with Python 3.13)
- Docker with Docker Compose, for PostgreSQL and Redis (verified with Docker 29.9 and Compose 5.7)

## Installation

```bash
git clone https://github.com/Ressad-13/creative-ai-studio.git
cd creative-ai-studio

# Frontend
npm install

# Backend (virtual environment in backend/.venv)
cd backend
python3 -m venv .venv
.venv/bin/pip install --require-hashes --no-deps -r requirements-dev.lock   # Windows: .venv\Scripts\pip …
cd ..
```

### Python dependencies

`backend/pyproject.toml` declares the direct dependencies. `backend/requirements.lock` (runtime) and `backend/requirements-dev.lock` (runtime + dev tools) pin **every** package, transitive ones included, with SHA-256 hashes. The Dockerfile and CI install only from these files, with `pip install --require-hashes --no-deps`: pip refuses any file whose hash differs and installs nothing that is not listed.

After changing a dependency in `pyproject.toml`, regenerate both files with [uv](https://docs.astral.sh/uv/), from `backend/`:

```bash
uv pip compile pyproject.toml --universal --python-version 3.12 --generate-hashes -o requirements.lock
uv pip compile pyproject.toml --extra dev -c requirements.lock --universal --python-version 3.12 --generate-hashes -o requirements-dev.lock
```

`tests/test_lock_files.py` fails if the lock files no longer satisfy `pyproject.toml`.

The CI dependency audit installs `pip-audit` from `requirements-audit.lock`, generated the same way from `requirements-audit.in`:

```bash
uv pip compile requirements-audit.in --universal --python-version 3.12 --generate-hashes -o requirements-audit.lock
```

## Configuration

| File | Read by | Purpose |
| --- | --- | --- |
| `.env` (copy of `.env.example`) | Docker Compose | `POSTGRES_PASSWORD` is required. Choose your own local value. |
| `.env.local` (optional) | Next.js | `NEXT_PUBLIC_API_URL` (`next dev` default: `http://localhost:8000`; **required** for `npm run build`), `NEXT_PUBLIC_APP_NAME` |
| `backend/.env` (copy of `backend/.env.example`) | FastAPI | `APP_ENV`, `CORS_ORIGINS`, `DATABASE_URL`, `REDIS_URL`, `HEALTH_CHECK_TIMEOUT_SECONDS`, `HEALTH_CACHE_TTL_SECONDS`, `LOG_LEVEL` |

- `.env*` files are git-ignored. Only the `.example` files are committed.
- `NEXT_PUBLIC_*` values are sent to the browser and baked in at build time. Never put secrets in them, and rebuild after changing them.
- A production build (`npm run build`, `npm run check`) fails if `NEXT_PUBLIC_API_URL` is missing or invalid (absolute `http(s)` URL, no credentials, query string or fragment). There is no `localhost` fallback in production: the development default `http://localhost:8000` applies to `next dev` only. Next.js also reads `NEXT_PUBLIC_API_URL` from `.env`, so a copy of `.env.example` sets it for local builds.
- `CORS_ORIGINS` must list the exact origin of the frontend (default `http://localhost:3000`). `*` is rejected at startup.
- `DATABASE_URL` must use the same user, password and database as the root `.env`.

## Starting the application

**Option A: everything in Docker except the frontend**

```bash
cp .env.example .env              # then set POSTGRES_PASSWORD
docker compose up -d --build      # PostgreSQL, Redis and the backend on http://localhost:8000
npm run dev                       # frontend on http://localhost:3000
```

**Option B: backend on the host (hot reload)**

```bash
cp .env.example .env              # then set POSTGRES_PASSWORD
cp backend/.env.example backend/.env   # then put the same password in DATABASE_URL
docker compose up -d postgres redis
cd backend && .venv/bin/uvicorn --factory app.main:create_app --reload --port 8000
# in another terminal, from the repository root:
npm run dev
```

Open http://localhost:3000. The **Backend API** card on the dashboard calls `GET /health` from the browser. It shows **Connected**, **Degraded** (a dependency is down or not configured) or **Unreachable**, together with the measured latencies. Interactive API docs are at http://localhost:8000/docs; they are turned off when `APP_ENV=production`.

Stop the services with `docker compose down`. Add `-v` to also delete the database volume.

PostgreSQL applies `POSTGRES_PASSWORD` only when the volume is first created. If you change the password later, `/health` reports the database as `error`. Run `docker compose down -v` to recreate the volume; this deletes local data.

**Behind a TLS-intercepting proxy** (corporate networks, some sandboxes), `pip install` inside `docker build` can fail with `certificate verify failed`, because the container does not trust the proxy's CA. Do not disable verification and do not edit the Dockerfile. Provide the CA to the build instead, for example by building from a local copy of the Dockerfile that mounts the CA file read-only into the pip step through a BuildKit `--build-context` and sets `PIP_CERT`.

## Commands

### Frontend (repository root)

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server on http://localhost:3000 |
| `npm run build` | Production build |
| `npm start` | Serve the production build (run `npm run build` first) |
| `npm run typecheck` | Generate route types, then run `tsc --noEmit` (strict mode) |
| `npm run lint` | ESLint (Next.js core-web-vitals + TypeScript rules) |
| `npm run api:types` | Regenerate `src/types/api.generated.ts` from `contracts/openapi.json` (openapi-typescript) |
| `npm run api:types:check` | Fail if the generated API types are out of date |
| `npm run test:unit` | Unit tests with the Node.js test runner (`tests/unit/`; Node.js 22.18 or later, which runs TypeScript directly) |
| `npm run check` | Type check, lint, then production build (needs `NEXT_PUBLIC_API_URL`) |
| `npm run test:e2e` | Playwright end-to-end tests against the real backend and frontend |
| `npm run verify:phase1` | Full integration check: starts FastAPI, builds and starts Next.js with `NEXT_PUBLIC_API_URL`, drives Chromium, stops and restarts the backend. Writes `test-results/phase1-verification.json`. It overwrites `.next`, so run `npm run build` again before `npm start`. |

The end-to-end tests start the backend (`backend/.venv`) and the frontend dev server, or reuse ones already running on ports 8000 and 3000. Before the first run, install the browser with `npx playwright install chromium`. With PostgreSQL and Redis running, the dashboard reports **Connected**; otherwise it reports **Degraded**, and the tests accept both.

To reproduce the phase 1 validation with real PostgreSQL and Redis:

```bash
docker compose up -d postgres redis
DATABASE_URL=postgresql://cas:<POSTGRES_PASSWORD>@127.0.0.1:5432/creative_ai_studio \
REDIS_URL=redis://127.0.0.1:6379/0 npm run verify:phase1
```

Without those two variables, the script expects `/health` to report `degraded`.

### Backend (`backend/`)

| Command | Purpose |
| --- | --- |
| `.venv/bin/uvicorn --factory app.main:create_app --reload` | Development server on http://localhost:8000. The settings are read when the server starts (`uvicorn app.main:app` still works). |
| `.venv/bin/pytest` | Unit tests. The integration test is skipped unless its environment variables are set. |
| `TEST_DATABASE_URL=… TEST_REDIS_URL=… .venv/bin/pytest -m integration` | Health checks against real PostgreSQL and Redis |
| `.venv/bin/ruff check . && .venv/bin/ruff format --check .` | Lint and formatting check |
| `.venv/bin/python scripts/export_openapi.py` | Regenerate `contracts/openapi.json` from the code (then run `npm run api:types` at the root) |
| `.venv/bin/python scripts/new_module.py <name>` | Create a backend module (route, schemas, service, first test); routes are registered automatically |

From the repository root, `python3 scripts/check_docs.py` checks the specification documents and `python3 scripts/check_scope.py` checks that a `claude/<track>-<topic>` branch stays within its track ([PARALLEL_DEVELOPMENT.md](PARALLEL_DEVELOPMENT.md)).

## Continuous integration

`.github/workflows/ci.yml` runs on pull requests to `main` or to a `claude/**` branch, and on pushes to `main`. Every job uses standard GitHub-hosted Ubuntu runners, free for this public repository; there is no macOS job. Jobs:

| Job | What it runs |
| --- | --- |
| `frontend` | `npm ci`, `npm run api:types:check`, `npm run test:unit`, `npm run check` with a placeholder `NEXT_PUBLIC_API_URL`, then a check that the client bundle contains no `localhost:8000` |
| `node-minimum` | On Node.js 20.9.0 (the `engines` minimum): `npm ci`, `verify-phase1.mjs --self-check`, production build |
| `dependency-audit` | `npm audit --audit-level=high`; `pip-audit` (hash-locked, `backend/requirements-audit.lock`) on every Python lock file |
| `scope` (pull requests) | `scripts/check_scope.py`: a track branch changes only its paths (`.github/tracks.json`) |
| `backend` | `scripts/check_docs.py`, hash-verified install from `requirements-dev.lock`, Ruff lint and format check, `pytest -m "not integration"` (includes the lock file consistency check) |
| `integration` (after both) | `docker compose build --pull` with the committed Dockerfile; `docker compose up --wait` (PostgreSQL, Redis, backend); `scripts/check_backend_endpoints.py`, including 200 concurrent `/health` requests; `pytest -m integration` against the real services (fails, rather than skips, when not configured); Playwright e2e against the containerized backend; `npm run verify:phase1` |

`.github/dependabot.yml` opens weekly update pull requests for npm, pip (`backend/pyproject.toml`; regenerate the lock files afterwards), the GitHub Actions and the backend base image. Dependabot only reads this file on the default branch, so it takes effect after the merge.

The workflow stores no secret: the PostgreSQL password is generated for each run and masked in the logs. The token is read-only (`contents: read`), and every action is pinned to the commit SHA of a release.

## API

| Endpoint | Purpose | Touches PostgreSQL / Redis |
| --- | --- | --- |
| `GET /health/live` | Liveness: the process answers. Always `200 {"status": "ok"}`. Used by the Docker healthcheck. | Never |
| `GET /health/ready` | Readiness: `200 {"status": "ready", …}` when both dependencies answer, otherwise `503 {"status": "not_ready", …}`. Returns the status of each check only (no latency, version or environment). | Cached check |
| `GET /health` | Detailed report shown on the dashboard. Always `200` while the process runs. | Cached check |

```json
{
  "status": "ok",
  "service": "creative-ai-studio-api",
  "version": "0.1.0",
  "environment": "development",
  "timestamp": "2026-12-06T15:11:46.871979Z",
  "checks": {
    "database": { "status": "ok", "latency_ms": 9.08, "detail": null },
    "redis": { "status": "ok", "latency_ms": 3.77, "detail": null }
  }
}
```

`status` is `"degraded"` when a check is `"error"` or `"not_configured"`. Each check performs a real `SELECT 1` or `PING`, with a timeout. `timestamp` is the time the checks ran. Connection URLs and credentials never appear in responses or logs, and process uptime is not published.

**Connection budget.** Check results are cached for `HEALTH_CACHE_TTL_SECONDS` (default 5 s), and concurrent requests share one in-flight check. Whatever the request rate, `/health` and `/health/ready` open at most one connection per dependency per cache window and per worker process; with the cache disabled (`0`), concurrent requests still share a single check. Before this, every request opened its own PostgreSQL connection, and 200 concurrent requests exhausted `max_connections`. These endpoints are not rate-limited yet; put the API behind a rate-limiting proxy before exposing it publicly.

**Security headers.** Every API response, errors included, carries `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (without the CSP on `/docs`, which loads Swagger UI from a CDN in development). CORS allows the listed origins, the `GET` method and the `Content-Type` header only.

The frontend (`next.config.ts`, `src/config/security-headers.ts`) sends a Content-Security-Policy whose `connect-src` is limited to the app and the origin of `NEXT_PUBLIC_API_URL`, plus `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` and `Cross-Origin-Opener-Policy`, and no `X-Powered-By`. `script-src` keeps `'unsafe-inline'`, because the prerendered pages contain the inline scripts that Next.js needs for hydration; a nonce would force dynamic rendering. `Strict-Transport-Security` must be set by the HTTPS reverse proxy in production.

All errors share one JSON shape: `{"error": {"code": "not_found", "message": "Not Found"}}`. Unexpected exceptions return a generic `500 internal_error`, keep their CORS headers, and are logged on the server with a stack trace.

## Technology

| Area | Choice |
| --- | --- |
| Framework | Next.js 16.5 (App Router, Turbopack, Cache Components) |
| UI | React 19.3 |
| Language | TypeScript 5, `strict: true` |
| Styling | Tailwind CSS 4.3 with CSS-variable design tokens |
| Linting | ESLint 10 with `eslint-config-next` |
| E2E tests | Playwright 1.63 (`@playwright/test`) |
| Backend | Python, FastAPI 0.165, Uvicorn 0.55, pydantic-settings 2.16 |
| Data services | PostgreSQL 17 (psycopg 3.3), Redis 7 (redis-py 8.2) |
| Backend tooling | Pytest 9.2, httpx2 2.18 (FastAPI test client), Ruff 0.17 |

The frontend has no runtime dependencies besides `next`, `react` and `react-dom`. Icons are an in-house SVG set (`src/components/ui/icon.tsx`). The Geist fonts come from `next/font`, which downloads them at build time and serves them from the app. The browser makes no request to Google.

## Project structure

```
backend/
  app/
    main.py               App factory (uvicorn --factory): CORS, security headers, errors, routers
    core/config.py        Settings from environment variables (validated)
    core/security.py      Security headers on API responses
    core/errors.py        JSON error responses, catch-all 500 handler
    api/router.py         Root router; registers every module of api/routes automatically (feature routers under /api/v1)
    api/deps.py           Request dependencies (settings and health cache from app.state)
    api/routes/health.py  GET /health, /health/live, /health/ready
    schemas/              Pydantic response models (API contract)
    services/             Application logic (cached, single-flight health checks)
    infrastructure/       External service probes (PostgreSQL, Redis)
  tests/                  Pytest suite (unit + integration)
  Dockerfile, pyproject.toml, .env.example
  requirements.lock       Hash-pinned runtime dependencies (Docker)
  requirements-dev.lock   Hash-pinned runtime + dev dependencies (local, CI)
  requirements-audit.*    pip-audit tooling for the CI dependency audit (hash-pinned)
e2e/                      Playwright end-to-end tests
tests/unit/               Node.js unit tests (API URL resolution, security headers)
scripts/                  verify-phase1.mjs (full integration check), check_backend_endpoints.py (HTTP smoke checks)
.github/workflows/ci.yml  Continuous integration
.github/dependabot.yml    Automated dependency updates
CHANGELOG.md              Notable changes
docker-compose.yml        PostgreSQL, Redis and backend for development
src/
  proxy.ts                Returns a real 404 for unknown module paths, before rendering starts
  app/                    Routes (App Router)
    layout.tsx            Root layout: fonts, metadata, AppShell
    page.tsx              Dashboard
    [module]/page.tsx     Status page of each registered module (prerendered)
    loading.tsx           Route loading state
    error.tsx             Route error boundary (inside the shell)
    global-error.tsx      Root-layout error boundary
    not-found.tsx         404 page
    globals.css           Design tokens and base styles
    icon.svg              App icon
  components/
    ui/                   Generic primitives: Button, Card, StatusBadge, Icon, Skeleton
    layout/               AppShell, sidebar and mobile navigation, PageHeader
    feedback/             Shared ErrorState
  modules/
    dashboard/            Dashboard view and foundation checklist
    workspace/            Module overview page for modules not built yet
  config/
    app.ts                Non-secret application configuration
    api-url.ts            NEXT_PUBLIC_API_URL validation (no localhost fallback in production)
    security-headers.ts   Frontend security headers and Content-Security-Policy
    modules.ts            Module registry (single source of truth)
    navigation.ts         Navigation derived from the registry
  services/api/           HTTP client (timeouts, typed errors) and endpoint functions
  hooks/                  React hooks (useBackendHealth)
  lib/                    Small utilities
  types/                  Shared types, including the /health contract
```

Folders such as `stores/` are not created yet. They will be added together with the code that needs them, so the tree holds no empty placeholders.

### Conventions

- **Module registry:** to add a module, add an entry to `src/config/modules.ts`. The navigation, the dashboard and the route at `/<module-id>` update automatically. The `status` field must match reality: only set `completed` once the module's processing engine works and its tests pass.
- **Design tokens:** colors, shadows and animations are CSS variables in `globals.css`. Tailwind exposes them as semantic utilities (`bg-surface`, `text-fg-muted`, `border-line`, `bg-accent`…). Do not use raw color values in components. Dark is the default theme. A light token set exists under `[data-theme="light"]` but is not exposed in the UI yet.
- **API calls:** components never call `fetch` directly. They go through `src/services/api`, which turns every failure into an `ApiError` (`network`, `timeout`, `http`, `invalid_response`) and validates response shapes at runtime. There is no fallback or fake data: when the backend fails, the UI shows the error.
- **Shared types:** `src/types/health.ts` mirrors `backend/app/schemas/health.py`. Update both together.
- **Errors:** route errors render `ErrorState` inside the shell, so navigation keeps working. Raw error messages are never displayed (SECURITY.md §4). Only the server digest is shown.
- **Loading:** `loading.tsx` provides a skeleton. `Skeleton` respects `prefers-reduced-motion`.
- **Accessibility:** skip link, landmarks, `aria-current` on the active link, visible focus rings, 44 px minimum touch targets, and a mobile drawer based on the native `<dialog>` element (focus trap, Escape to close).

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): target architecture
- [PRODUCT_REQUIREMENTS.md](PRODUCT_REQUIREMENTS.md): product vision, scope, releases, economics and risks
- [FEATURES.md](FEATURES.md): functional specification and feature catalog (IDs, priorities, platforms, phases, real status)
- [COMPETITIVE_BENCHMARK.md](COMPETITIVE_BENCHMARK.md): competitors, from dated official sources
- [ROADMAP.md](ROADMAP.md): development phases and releases
- [AI_MODELS.md](AI_MODELS.md): AI model registry requirements, execution environments and license inventory
- [TECHNICAL_DECISIONS.md](TECHNICAL_DECISIONS.md): decision register
- [SECURITY.md](SECURITY.md): security policy
- [CONTRIBUTING.md](CONTRIBUTING.md): workflow
- [DEVELOPMENT_RULES.md](DEVELOPMENT_RULES.md): development rules
- [PROJECT_STATUS.md](PROJECT_STATUS.md): verified implementation status
- [API_CONTRACTS.md](API_CONTRACTS.md): API contract, conventions and proposed v0 resources
- [PARALLEL_DEVELOPMENT.md](PARALLEL_DEVELOPMENT.md): tracks, branches, ownership, tests and zero-cost rules for parallel work
