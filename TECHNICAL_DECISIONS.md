TECHNICAL DECISIONS

1. Purpose

This document records the major technical decisions for Creative AI Studio.

Its purpose is to maintain architectural consistency, avoid unnecessary technology changes and ensure that every technical choice supports the long-term product vision.

Claude Code must read this document before making architectural changes.

2. Decision Principles

Every major technical decision must prioritize:

1. Functional reliability.
2. Professional output quality.
3. Performance and scalability.
4. Security and privacy.
5. Open-source compatibility.
6. Local processing capabilities.
7. Maintainability.
8. Reasonable infrastructure costs.

Do not select a technology simply because it is popular or easy to integrate.

Evaluate its real suitability for the project.

3. Initial Technology Direction

The following technologies are proposed, not yet confirmed as implemented.

Update (2026-12-06): the technologies marked [IMPLEMENTED] below are now used in the code and covered by passing tests and CI (see DEC-009 to DEC-013 and PROJECT_STATUS.md). Every unmarked item is still a proposal.

Frontend

* Next.js [IMPLEMENTED: 16.5.0]
* React [IMPLEMENTED: 19.3.1]
* TypeScript [IMPLEMENTED: 5.9.3, strict]
* Tailwind CSS [IMPLEMENTED: 4.3.3]
* Radix UI
* Zustand
* TanStack Query

Browser Processing

* Canvas API
* WebGL
* WebGPU when supported
* Web Workers
* WebAssembly

Backend

* Python [IMPLEMENTED: 3.13 in Docker and CI; 3.12 minimum]
* FastAPI [IMPLEMENTED: 0.165.2]
* PostgreSQL [IMPLEMENTED: 17, connectivity check only; no schema yet]
* Redis [IMPLEMENTED: 7, connectivity check only; no use yet]
* Celery or an equivalent background job system

Media Processing

* FFmpeg
* FFmpeg.wasm where appropriate
* OpenCV
* Native browser media APIs

AI Infrastructure

* ONNX Runtime
* Transformers.js
* ComfyUI integration
* Local model execution
* Optional external AI providers

Storage

* Local storage during development where appropriate.
* S3-compatible object storage for scalable deployments.
* MinIO as a possible self-hosted option.

Testing

* Vitest
* Playwright [IMPLEMENTED: 1.63.0]
* Pytest [IMPLEMENTED: 9.2.0]

Deployment

* Docker [IMPLEMENTED: backend image and Docker Compose for development services]
* Environment-based configuration [IMPLEMENTED]
* CI/CD pipeline when appropriate [CI IMPLEMENTED: GitHub Actions; no deployment pipeline]

4. Architecture Decisions

DEC-001 — Modular Architecture

Status: APPROVED (2026-12-06, implemented in the phase 1 foundation)

Implementation: one backend application (modular monolith, no microservices) layered as core / api / schemas / services / infrastructure; a frontend organized by module (src/modules) with a single module registry (src/config/modules.ts). Media processing and AI integration layers do not exist yet.

Use a modular monolith initially.

Each major module must have clearly defined responsibilities and interfaces.

Avoid premature microservices.

Separate components into:

* User interface.
* Application services.
* Media processing.
* AI integrations.
* Data access.
* Infrastructure.

DEC-002 — Processing Architecture

Status: PROPOSED

Support three processing modes:

1. Browser processing.
2. Backend or local processing.
3. Optional external GPU or API processing.

Select the appropriate mode based on workload, hardware, privacy and output quality.

DEC-003 — Non-Destructive Editing

Status: PROPOSED

Original media must remain protected.

Editing operations should use reversible parameters, processing graphs or equivalent non-destructive structures wherever technically appropriate.

Preserve editing history and support undo and redo.

DEC-004 — AI Model Abstraction

Status: PROPOSED

AI models must be integrated through standardized adapters.

The application must not depend on a single model provider.

Models should be replaceable without redesigning the entire application.

DEC-005 — Background Processing

Status: PROPOSED

Long-running operations must use background processing where appropriate.

Examples:

* Video rendering.
* AI video generation.
* High-resolution image processing.
* Batch operations.
* Model downloads.

Provide task progress, cancellation where supported and error reporting.

DEC-006 — Media Storage

Status: PROPOSED

Separate media metadata from the physical storage of media files.

Support large files and avoid storing large binary assets directly in ordinary database records.

DEC-007 — Security

Status: PROPOSED (partially implemented: credentials only in server-side environment variables, explicit CORS origins, methods and headers, generic error messages, security headers on frontend and API responses, automated dependency audit. Authentication, authorization and access controls do not exist yet.)

Keep credentials and API keys on secure server-side systems.

Apply authentication, authorization, input validation and access controls.

DEC-008 — Responsive Platform

Status: APPROVED (2026-12-06, implemented in the application shell)

Implementation: responsive shell with a desktop sidebar and a mobile navigation drawer; the end-to-end tests run on a desktop and a mobile (Pixel 7) profile. It applies to the screens that exist today (dashboard and module status pages).

Support desktop and mobile web interfaces.

Prioritize professional desktop workflows while ensuring that essential functions remain usable on mobile devices.

DEC-009 — Frontend Stack

Status: APPROVED (2026-12-06)

Next.js 16.5.0 (App Router, Turbopack, Cache Components), React 19.3.1, TypeScript 5.9.3 in strict mode, Tailwind CSS 4.3.3, ESLint 10 with eslint-config-next 16.5.0. Node.js 22 in CI (minimum 20.9, from Next.js).

Rationale: matches the proposed direction in section 3; current stable releases. Radix UI, Zustand and TanStack Query are not installed and remain proposals until a feature needs them.

DEC-010 — Backend Stack

Status: APPROVED (2026-12-06)

Python 3.13 (3.12 minimum), FastAPI 0.165.2, Uvicorn 0.55.0, pydantic-settings 2.16.4 for environment-based configuration.

Rationale: matches the proposed direction in section 3. Celery or another job system is not installed and remains a proposal (DEC-005).

DEC-011 — Data Services

Status: APPROVED (2026-12-06) for the services themselves; their usage is still to be designed.

PostgreSQL 17 (psycopg 3.3.9) and Redis 7 (redis 8.2.0), run with Docker Compose for development. Only connectivity is implemented (health checks). No schema, migration tool, cache or queue usage exists yet.

DEC-012 — Testing and Continuous Integration

Status: APPROVED (2026-12-06)

Pytest 9.2.0 (backend unit and integration tests), Playwright 1.63.0 (end-to-end, desktop and mobile), Ruff 0.17.6 (lint and format), GitHub Actions CI with least-privilege permissions and actions pinned to commit SHAs, a build on the minimum Node.js version (20.9.0), a dependency audit (npm audit, pip-audit) and Dependabot. Frontend unit tests use the built-in Node.js test runner; Vitest is not installed yet.

DEC-013 — Reproducible Python Dependencies

Status: APPROVED (2026-12-06)

Direct dependencies are declared in backend/pyproject.toml. backend/requirements.lock and backend/requirements-dev.lock pin every package, transitive ones included, with SHA-256 hashes; they are generated with uv (universal resolution, Python 3.12+). Docker and CI install only from them, with pip --require-hashes --no-deps.

Rationale: reproducible builds and protection against modified or substituted packages (technical review finding M1).

5. AI Model Selection Policy

Before integrating a model, evaluate:

* Model quality.
* Inference speed.
* Memory requirements.
* GPU requirements.
* Commercial license.
* Maintenance activity.
* Integration complexity.
* Input and output compatibility.
* Local execution possibilities.

Never assume that open-source software automatically means unrestricted commercial model usage.

Record the exact model version and license.

6. Performance Decisions

Prefer:

* GPU acceleration where available.
* Asynchronous processing.
* Efficient memory management.
* Streaming for large files.
* Progressive loading.
* Caching where appropriate.
* Background workers.

Do not sacrifice output quality merely to reduce processing time without giving the user control.

7. Dependency Policy

Before adding a dependency:

1. Check whether an existing dependency already solves the problem.
2. Verify maintenance and compatibility.
3. Review its license.
4. Evaluate security implications.
5. Consider bundle size and performance.
6. Document why it is necessary.

Avoid unnecessary dependency duplication.

8. Decision Change Procedure

Claude Code must not silently replace a major technology.

Before changing an established decision, provide:

* Existing decision.
* Proposed replacement.
* Technical reason.
* Advantages.
* Disadvantages.
* Migration impact.
* Security implications.
* Cost implications.
* Recommendation.

Wait for explicit authorization before making major architectural replacements.

9. Decision Register

ID	Decision	Status
DEC-001	Modular architecture	APPROVED
DEC-002	Multiple processing modes	PROPOSED
DEC-003	Non-destructive editing	PROPOSED
DEC-004	AI model abstraction	PROPOSED
DEC-005	Background processing	PROPOSED
DEC-006	Separate media storage	PROPOSED
DEC-007	Secure backend architecture	PROPOSED (partially implemented)
DEC-008	Responsive platform	APPROVED
DEC-009	Frontend stack (Next.js, React, TypeScript, Tailwind CSS)	APPROVED
DEC-010	Backend stack (Python, FastAPI)	APPROVED
DEC-011	Data services (PostgreSQL, Redis)	APPROVED
DEC-012	Testing and CI (Pytest, Playwright, Ruff, GitHub Actions)	APPROVED
DEC-013	Hash-locked Python dependencies	APPROVED

10. Important Rule

A proposed technology is not an implemented technology.

Update this document when a decision is approved, changed or replaced.

Never present an unverified technical choice as an established project capability.
