PARALLEL DEVELOPMENT

Status: in force since 2026-12-06. Phase 1 authorized by the owner on 2026-12-06. PR #1 stays
unmerged, so integration option B applies: track branches start from base_branch
(.github/tracks.json) and are integrated by the coordinator after review; nothing is merged
automatically and main is never modified.

1. Purpose

Allow several modules to be developed at the same time on isolated branches, without
conflicts, without changes outside a branch's scope and without breaking the shared
foundation. The rules below are enforced by tools where possible:

* .github/tracks.json: the tracks, their paths, their status, the coordinator-only files.
* scripts/check_scope.py: refuses a track branch that changes a file outside its track
  (CI job "Scope", pull requests only; standard library, no dependency).
* contracts/openapi.json and src/types/api.generated.ts: the single API contract, checked
  for drift by backend/tests/test_openapi_contract.py and npm run api:types:check.
* backend/app/api/router.py: route modules in backend/app/api/routes/ are registered
  automatically, so a new backend module never edits a shared file.
* backend/scripts/new_module.py: creates the four files of a new backend module.

2. Branches

* Coordinator branch: claude/zealous-einstein-abv3hh (PR #1, the foundation), then
  claude/integration-* if an integration branch is authorized. Only the coordinator
  changes the coordinator-only files and merges nothing automatically.
* Track branches: claude/<track>-<topic>, for example claude/backend-accounts-signup or
  claude/web-dashboard-shell. <track> is a key of .github/tracks.json; the longest
  matching track name wins. Any other claude/ branch fails the scope check.
* main is never modified by an agent. No branch is merged automatically: every merge is
  a decision of the owner, after review of the evidence.

Integration strategy (decision required before phase 1, see section 9):

* Option A (recommended): PR #1 is merged into main by the owner first; each track
  branch starts from main and opens its own pull request against main. Simple history,
  CI runs on every pull request, the owner merges one track at a time.
* Option B: track branches start from the coordinator branch and are integrated into a
  claude/integration-<date> branch, tested together, then proposed to the owner. Useful
  only if PR #1 must stay open; more merge work.

3. Tracks

The paths of each track are the authority in .github/tracks.json; this table summarizes.

Track             Status   Roadmap   Scope
backend-accounts  planned  1B        accounts and authentication: routes, schemas, services, migrations, tests (ACC)
backend-media     planned  1B        media library, storage, previews, background jobs (MED, CLD)
backend-projects  planned  1B        projects, non-destructive operations (PRJ)
web               planned  2A        Next.js pages, components, modules, hooks, services, types, unit and e2e tests
ios               blocked  3         ios/ only; blocked until a free macOS build route and DEC-014 open points 1, 2, 4, 5 are decided
quality           planned  1B        cross-track end-to-end, integration and security tests

The photo, video, audio and AI studios have no track: they do not start before the owner
authorizes their phase.

4. Ownership and the single-writer rule

* Every file has exactly one writer: one track, or the coordinator.
* Coordinator-only files: every *.md document, .github/*, scripts/*, backend/scripts/*,
  package.json and package-lock.json, backend/pyproject.toml and the lock files,
  Dockerfile, docker-compose.yml, the TypeScript, ESLint, Next.js and Playwright
  configuration, src/config/*, src/proxy.ts, backend/app/main.py, backend/app/api/router.py,
  backend/app/api/deps.py, backend/app/core/*, backend/app/schemas/base.py,
  backend/tests/conftest.py.
* A track that needs a change in a coordinator-only file (a dependency, a setting, a shared
  dependency function such as current_user) asks the coordinator, who lands it first on
  the coordinator branch; the track then rebases.
* Generated files (contracts/openapi.json, src/types/api.generated.ts) may be changed by
  any track, but only by regenerating them. On a conflict, never edit by hand: take either
  side and regenerate (python backend/scripts/export_openapi.py, then npm run api:types).
* Documentation: tracks write a change note (changes/<track>-<topic>.md, format in
  changes/README.md) instead of editing CHANGELOG.md, PROJECT_STATUS.md or FEATURES.md.

5. Interfaces between tracks

* HTTP API: defined only by the FastAPI code and published in contracts/openapi.json.
  Conventions and the v0 resources are in API_CONTRACTS.md. A breaking change to an
  endpoint used by another track needs the coordinator's agreement.
* Backend modules: a track adds backend/app/api/routes/<resource>.py exposing
  `router = APIRouter(prefix="/api/v1/<resource>")`, its schemas and services; it never
  imports another track's services directly. Shared needs go through coordinator-owned
  dependencies (backend/app/api/deps.py).
* Web: types come only from src/types/api.generated.ts (directly or through re-exports
  in src/types/), never written by hand for API bodies.
* iOS (later): the Swift client is generated from the same contract (API_CONTRACTS.md
  section 9).

6. Definition of done for a track branch

1. Only the track's paths, generated files and one change note are changed (scope check).
2. Every new behavior has tests: unit tests in the track; API tests through the FastAPI
   test client; web unit tests (node:test) and, for pages, Playwright tests.
3. The full local suite passes (section 7) and the CI passes on the pull request.
4. The contract and the generated types are up to date.
5. The change note lists the features, the evidence, the limits and what needs manual
   validation. No feature is declared COMPLETED without evidence.
6. No paid service, paid dependency, trial or non-standard runner (section 8).

6b. Database work in a track

* A track adds its tables in backend/app/models/<track resource>.py, with foreign keys to
  users.id (ON DELETE CASCADE). It never writes a migration: the coordinator generates it.
* Tests use the shared fixtures of tests/conftest.py (app, api, db_session, user_factory,
  login, auth_headers). They must pass on SQLite and on PostgreSQL
  (TEST_POSTGRES_URL=postgresql://... .venv/bin/pytest).

7. Test strategy

Level         Tool                                   Where                         Runs
Unit          pytest (backend), node:test (web)      backend/tests, tests/unit     every push and pull request
Contract      pytest drift test, api:types:check     test_openapi_contract.py      every push and pull request
API           FastAPI TestClient                     backend/tests/test_<x>_api.py every push and pull request
Integration   Docker Compose, PostgreSQL, Redis      CI job "Integration"          every push and pull request
End-to-end    Playwright (Chromium)                  e2e/                          CI job "Integration"
Scope         scripts/check_scope.py                 CI job "Scope"                pull requests
Documentation scripts/check_docs.py                  CI job "Backend"              every push and pull request
Validation    manual checks by the owner             listed in the change note     before each merge

Local commands (all free, no network access needed except the first installs):

* Backend: cd backend && .venv/bin/ruff check . && .venv/bin/ruff format --check . && .venv/bin/pytest -m "not integration"
* Web: npm run test:unit && npm run api:types:check && NEXT_PUBLIC_API_URL=https://api.ci.invalid npm run check
* Documents and scope: python3 scripts/check_docs.py && python3 scripts/check_scope.py --base origin/main

Coverage measurement (pytest-cov, MIT license) is not installed: adding it requires the
owner's agreement and regenerating the hash-locked requirements (decision in section 9).

8. Zero-cost rules

* The repository is public: GitHub Actions jobs on standard GitHub-hosted runners
  (ubuntu-24.04) are free and not counted against a quota. Larger runners and any
  self-hosted or third-party runner service are not used.
* No macOS runner is used. For a private repository macOS minutes are billed; even for a
  public repository the owner must authorize any macOS job first.
* Each workflow keeps `concurrency` with `cancel-in-progress` so superseded runs stop.
* No paid API, paid SaaS, trial that converts to a paid plan, or automatic billing.
* New dependencies: open-source license compatible with the project, no paid tier needed,
  versions pinned (exact npm versions, hash-locked Python requirements), checked by
  npm audit and pip-audit. Every addition is recorded in the change note and approved by
  the coordinator.

9. Decisions required before phase 1

1. Merge of PR #1 by the owner, and integration option A or B (section 2).
2. Authorization to create the first track branches, and which ones.
3. pytest-cov (MIT, free): add it or not.
4. iOS build route without cost: the owner's Mac through Remote Control, or no build
   before phase 3; DEC-014 open points 1, 2, 4 and 5.
5. DEC-014 open points 3 (authentication), 6 (synchronization model), 8 (object storage)
   and 10 (migration tool), and DEC-005 (background jobs), needed by the backend tracks.
6. Free GitHub security features for the public repository (CodeQL, secret scanning,
   push protection): enable them or not (repository settings, owner only).
