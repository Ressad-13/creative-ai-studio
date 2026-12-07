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

iOS Application [APPROVED by DEC-014, NOT IMPLEMENTED]

* Swift
* SwiftUI
* Native iOS frameworks (PhotosUI, AVFoundation, Core Image, Metal, Core ML)
* XCTest or Swift Testing, XCUITest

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

Status: APPROVED (2026-12-06, implemented in the foundation, roadmap stage 1A)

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

Scope: this decision covers the web application, which stays usable in mobile browsers. The native iPhone experience is provided by the separate iOS application (DEC-014).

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

DEC-014 — Two Complementary Applications With a Shared Backend

Status: APPROVED (2026-12-06, owner decision). Implementation: web application and backend at foundation level (roadmap stage 1A); iOS application and synchronization NOT STARTED.

Decision

Creative AI Studio is developed as two complementary applications that share one backend:

1. A native iOS application in Swift and SwiftUI, designed first for iPhone: modular architecture, native iOS interface, media management and access to the iPhone's native capabilities, synchronized with the user's account and web projects.
2. A complete web application in Next.js, React and strict TypeScript, for desktop and mobile browsers: professional responsive interface and creative studios adapted to large screens.
3. A shared backend in Python and FastAPI with PostgreSQL, Redis and media storage suited to large files, exposing one secure API to both applications.
4. Synchronization of common user accounts, projects and media libraries, project history and versions, changes between iOS and the web, conflict handling and recovery after disconnection, with data protection and access control.

Rationale

* A native application gives the best access to the iPhone camera, photo library, media frameworks (AVFoundation, Core Image, Metal, Core ML), background transfers and iOS interface conventions.
* The web application remains the place for complete studios on large screens and needs no installation.
* One backend keeps a single source of truth for accounts, projects, media and AI tasks.

What does not change

* DEC-009 (web stack), DEC-010 (backend stack), DEC-011 (PostgreSQL and Redis) and DEC-001 (modular monolith) stay in force. No existing technology is removed.
* The Next.js application is not turned into an iOS application (no web view wrapper as a substitute for the native application).
* DEC-008 stays in force for the web application in mobile browsers.

Consequences

* Two client codebases (TypeScript and Swift) with no shared user interface code. They share the API contract (OpenAPI), the data model and the non-destructive operation model.
* The API must be versioned (/api/v1) with a deprecation policy, because published iOS versions cannot be updated instantly.
* DEC-006 (separate media storage) and DEC-005 (background processing) become prerequisites of the iOS application and of synchronization.
* Testing extends to XCTest or Swift Testing and XCUITest, and to cross-platform synchronization tests.
* CI needs macOS runners to build and test the iOS application.

Technical incompatibilities and constraints identified

* No code sharing between Next.js/React and SwiftUI: every screen exists twice. Only the API contract, the data model and the operation specification are shared.
* Rendering equivalence: the web (Canvas, WebGL/WebGPU, WebAssembly), iOS (Core Image, Metal, AVFoundation) and backend (FFmpeg, OpenCV) engines do not produce identical results by default (color management, resampling, codecs). Edits need a platform-neutral operation specification, reference renders and equivalence tests, or authoritative final renders on the backend.
* AI models: Transformers.js and ONNX Runtime (web) and Core ML (iOS) need converted models per platform; licenses must allow each platform where a model runs.
* Authentication: the current CORS policy targets browser calls without credentials and does not allow the Authorization header. Accounts need a mechanism that works for a browser (cookie session with CSRF protection, or tokens) and for a native client (tokens stored in the Keychain); the CORS policy will be widened only for what that mechanism needs.
* Large media: the API process must not stream large files. Direct, resumable uploads and downloads to object storage through short-lived URLs are required (iOS background transfers). The frontend Content-Security-Policy connect-src will have to include the storage origin.
* Offline work on iOS requires a local database and an ordered, idempotent change queue; the web application is online-first.
* App Store rules apply to the iOS application: account deletion in the app, Sign in with Apple if third-party sign-in is offered, privacy manifest and permission texts, review of generative AI content.
* The development environment used so far is Linux: it cannot build or test the iOS application, which requires macOS and Xcode.

Open points to decide before the corresponding phase

1. Repository layout: an ios/ folder in this repository, or a separate repository.
2. Minimum iOS version and iPad support.
3. Authentication mechanism and identity providers (including Sign in with Apple).
4. Local persistence on iOS (SwiftData, Core Data or SQLite).
5. Generation of the Swift and TypeScript API clients from OpenAPI.
6. Synchronization model and conflict policy per object type (operation log with optimistic concurrency, or CRDTs for specific data).
7. Real-time channel (WebSocket or server-sent events) and push notifications (APNs).
8. Object storage provider and media formats accepted on each platform (for example HEIC, HEVC, ProRes).
9. Feature scope of each studio on iOS, and where each operation runs (device, browser or backend).
10. Migration tool for the database schema.

DEC-015 — Feature Catalog as the Scope Reference

Status: APPROVED (2026-12-06). Documentation convention; no code involved.

Decision

* FEATURES.md is the single catalog of the product's features. Every feature has a unique, permanent ID (domain code and number, for example PHO-012), its platforms (WEB, IOS, API), a priority (P0 to P3), an indicative complexity (S, M, L, XL), its dependencies (feature IDs), the ROADMAP.md stage where it is delivered first, and its real status (COMPLETED, IN_PROGRESS, NOT_STARTED).
* Priority definitions: P0, required for the first public release (MVP) of the web and iOS applications; P1, required for the complete professional product; P2, advanced or differentiating; P3, exploratory or later.
* A status changes only after real verification; COMPLETED and IN_PROGRESS rows cite their evidence (code and tests). A planned feature is NOT_STARTED.
* PRODUCT_REQUIREMENTS.md, ROADMAP.md, ARCHITECTURE.md and PROJECT_STATUS.md refer to features by ID and quote the same totals. scripts/check_docs.py checks the catalog's structure, the references between the documents and these totals.

Rationale: one traceable scope for two applications and a backend, and a strict separation between planned and implemented features.

DEC-016 — Multi-Model AI With Local and Cloud Execution

Status: APPROVED as a principle (2026-12-06, owner requirement). Implementation: NOT STARTED. The choice of models and providers stays open and follows AI_MODELS.md and section 5.

Decision

* No single AI model or provider: each task (segmentation, restoration, transcription, image generation, video generation, language understanding) uses the model selected for it in the model registry.
* Four execution environments: on the iPhone (Core ML, Vision, Core Image, Metal), in the browser (ONNX Runtime Web, Transformers.js, WebGPU), on backend GPU workers, and through optional external providers behind server-side adapters (ARCHITECTURE.md, section 2.8).
* A backend router selects model and environment from capability, quality, license per platform (DEC-018), privacy setting, user plan, device capability and cost. Local execution is preferred when its quality is sufficient.
* Paid or external processing requires a cost estimate and the user's confirmation; sending media to an external provider requires the user's consent. Provider keys stay on the backend.
* Every AI task reports its real execution status; no result is simulated.

Rationale: quality per task, resilience to provider changes, privacy, and control of recurring GPU and API costs.

Consequences: model conversion and validation per platform; a model registry with license status per platform; usage metering; equivalence tests between on-device and backend results; GPU infrastructure or provider contracts before the AI stages (6A to 6E).

DEC-017 — Economic Model

Status: PROPOSED (2026-12-06). Requires the owner's decision before stage 7C. No price is decided.

Proposal

* Freemium: a free plan with real, limited features, so the product competes with free tools identified in COMPETITIVE_BENCHMARK.md.
* Subscriptions for the professional features and larger storage, with entitlements shared by the web and iOS applications for the same account.
* Credits or quotas for costly cloud processing (GPU generation, external providers), because these costs grow with use; local processing stays outside credits where possible.
* On iOS, digital features are sold through in-app purchase (App Review Guideline 3.1.1). Apple's commission applies (15 % under the App Store Small Business Program for developers with proceeds up to 1 million USD, per Apple's page consulted on 2026-12-06). Web payments go through a payment provider to be chosen.

Rationale and open points: PRODUCT_REQUIREMENTS.md, section 10 (economic strategy) and section 11 (costs). Plan contents and prices must be set from measured costs (GPU seconds, storage, egress) and from the benchmark, not from estimates alone.

DEC-018 — License Compliance for Models, Codecs and Dependencies

Status: APPROVED (2026-12-06). Formalizes the licensing requirements already present in AI_MODELS.md and in the dependency policy (section 7).

Decision

* A model, codec or library is used in a commercial product only if its license allows that use on the platform where it runs. Model code and model weights are checked separately.
* Models under non-commercial licenses (for example FLUX.1 [dev], per its license consulted on 2026-12-06) are not used in production without a commercial license from their owner.
* FFmpeg is used in an LGPL configuration (no --enable-gpl, no --enable-nonfree) unless a GPL build is explicitly approved for a component that is not distributed (backend only). Its legal page states that optional GPL parts make the whole FFmpeg build GPL.
* AI_MODELS.md keeps a license inventory with the license name, the source URL, the verification date and the restrictions. An entry whose license could not be verified stays LICENSE_UNKNOWN and cannot be enabled.
* Restrictions attached to outputs or to use (for example responsible-use clauses) are recorded and enforced where they apply.

Rationale: legal safety of a commercial product distributed on the App Store and on the web.

DEC-019 — Owner Decisions for Phase 1 Wave D (2026-12-07)

Status: APPROVED by the owner on 2026-12-07 (D5 provisionally). Implementation state is given for each point.

Decision

* D1 Storage: the local filesystem storage stays. Self-hosted S3-compatible servers are studied for later, with no paid cloud provider (docs/research/s3-self-hosted.md: SeaweedFS, Apache-2.0, first candidate; Garage second; MinIO community edition avoided). Nothing is deployed.
* D2 Email: emails stay logged locally; no external provider.
* D3 FFmpeg and HEIC: no integration before the licenses, build options, dependencies and redistribution duties are verified (docs/research/ffmpeg-licensing.md, docs/research/heic-licensing.md). Findings: the pillow-heif and PyAV wheels bundle x265/x264 (GPL); the recommended path is client-side decoding (ImageIO and AVFoundation on iOS, the browser on the web) now, and later a self-built LGPL decode-only FFmpeg or libheif/libde265 on the server. Patent questions on H.264, HEVC and AAC remain open: owner decision before any server-side video or HEIC processing.
* D4 iOS: the Swift client is generated from contracts/openapi.json on Linux (swift-openapi-generator, Apache-2.0) and built and tested on Linux in CI; the SwiftUI app structure exists but is not built (needs macOS: the owner's Mac with free Xcode). No paid macOS build, no purchase, no subscription.
* D5 Architecture (provisional): SQLAlchemy 2.x, Alembic, opaque bearer tokens and the PostgreSQL job queue (DEC-005) are kept behind modular interfaces so they can change.
* D6 Limits: JSON request bodies are limited to 1 MiB (MAX_REQUEST_BODY_BYTES) and refused with 413 before being read; uploads use chunks of MEDIA_UPLOAD_CHUNK_BYTES (8 MiB) up to MEDIA_MAX_UPLOAD_BYTES (5 GiB); projects and media endpoints are rate-limited per user. Implemented and tested on claude/integration-1d.
* Budget: zero additional spending.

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
DEC-014	Two complementary applications (native iOS and web) with a shared backend	APPROVED (iOS and synchronization not implemented)
DEC-015	Feature catalog as the scope reference (FEATURES.md)	APPROVED
DEC-016	Multi-model AI with local and cloud execution	APPROVED as a principle (not implemented)
DEC-017	Economic model (freemium, subscriptions, credits)	PROPOSED
DEC-018	License compliance for models, codecs and dependencies	APPROVED
DEC-019	Owner decisions for phase 1 wave D (storage, email, FFmpeg and HEIC, iOS, architecture, limits)	APPROVED (2026-12-07; D5 provisional)

10. Important Rule

A proposed technology is not an implemented technology.

Update this document when a decision is approved, changed or replaced.

Never present an unverified technical choice as an established project capability.
