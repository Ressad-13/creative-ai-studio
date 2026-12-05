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

Frontend

* Next.js
* React
* TypeScript
* Tailwind CSS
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

* Python
* FastAPI
* PostgreSQL
* Redis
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
* Playwright
* Pytest

Deployment

* Docker
* Environment-based configuration
* CI/CD pipeline when appropriate

4. Architecture Decisions

DEC-001 — Modular Architecture

Status: PROPOSED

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

Status: PROPOSED

Keep credentials and API keys on secure server-side systems.

Apply authentication, authorization, input validation and access controls.

DEC-008 — Responsive Platform

Status: PROPOSED

Support desktop and mobile web interfaces.

Prioritize professional desktop workflows while ensuring that essential functions remain usable on mobile devices.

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
DEC-001	Modular architecture	PROPOSED
DEC-002	Multiple processing modes	PROPOSED
DEC-003	Non-destructive editing	PROPOSED
DEC-004	AI model abstraction	PROPOSED
DEC-005	Background processing	PROPOSED
DEC-006	Separate media storage	PROPOSED
DEC-007	Secure backend architecture	PROPOSED
DEC-008	Responsive platform	PROPOSED

10. Important Rule

A proposed technology is not an implemented technology.

Update this document when a decision is approved, changed or replaced.

Never present an unverified technical choice as an established project capability.
