CREATIVE AI STUDIO — DEVELOPMENT ROADMAP

PROJECT MISSION

Build a complete professional AI-powered photo and video creative platform.

The objective is to combine professional editing, AI generation, advanced image processing, video production and post-production in one integrated product.

The product consists of two complementary applications that share one backend (TECHNICAL_DECISIONS.md, DEC-014; ARCHITECTURE.md, section 2):

* a native iOS application in Swift/SwiftUI, designed first for iPhone;
* a complete web application in Next.js, for desktop and mobile browsers;
* a shared Python/FastAPI backend with PostgreSQL, Redis and media storage, and synchronization of accounts, projects and media between the two applications.

Development must follow the phases below.

Do not attempt to build every module simultaneously.

Roadmap revision (2026-12-06): the roadmap was reorganized from 12 phases into 7 phases to add the native iOS application and multi-device synchronization. Every task of the previous phases is kept; each one now sits in a stage that names its former phase. Only stage 1A is complete. The iOS application and synchronization have not started.
⸻

PHASE 1 — COMMON TECHNICAL FOUNDATION

Objectives

Establish a stable and scalable technical foundation shared by the web application, the iOS application and the backend.

Stage 1A — Project foundation (formerly phase 1) — COMPLETED

Tasks

* Initialize Next.js application.
* Configure TypeScript.
* Configure Tailwind CSS.
* Establish frontend architecture.
* Establish Python FastAPI backend.
* Configure PostgreSQL.
* Configure Redis.
* Configure Docker.
* Create shared types.
* Configure environment variables.
* Implement error handling.
* Configure automated testing.
* Establish application routing.

Deliverables

* Running frontend.
* Running backend.
* Working database connection.
* Functional development environment.
* Initial documentation.

Completion criteria

The application must start correctly and communicate with the backend.

Verified status (2026-12-06)

Completion criterion met: real integration test passed (npm run verify:phase1, 13/13; 16/16 in its current version, which adds liveness, readiness, production configuration and security header checks), locally and in GitHub Actions CI. See PROJECT_STATUS.md for details.

* Done and verified: Next.js, TypeScript (strict), Tailwind CSS, frontend architecture, FastAPI backend, PostgreSQL and Redis connectivity, environment variables, error handling, application routing, automated tests (Pytest, Playwright).
* Docker: verified. docker-compose.yml runs PostgreSQL, Redis and the backend; the backend image is built from the unmodified Dockerfile in GitHub Actions CI (PR #1, all checks green on 2026-12-06).
* Shared types: maintained by hand (no generation from OpenAPI yet).

Stage 1B — Shared backend services

Objectives

Provide the backend services that both applications need before their features can persist data. Includes the backend part of the former phase 3 (project management).

Tasks

* Versioned API under /api/v1, with the OpenAPI schema as the contract for both clients.
* API versioning and deprecation policy (published iOS versions cannot be updated instantly).
* Generation or contract tests of the TypeScript and Swift API types from the OpenAPI schema.
* Database schema and migration tool.
* User accounts and authentication, usable by a browser and by a native iOS client.
* Authorization: every resource belongs to a user or is explicitly shared.
* Account deletion (also required for applications distributed on the App Store).
* Project creation, deletion, duplication and metadata storage (API).
* Media storage in S3-compatible object storage: direct, resumable uploads and downloads through short-lived URLs; checksums; metadata in PostgreSQL.
* Thumbnail and preview generation (background jobs).
* Background job system (DEC-005) with progress, cancellation and error reporting.
* Rate limiting and abuse protection for public endpoints.

Former phase 3 tasks covered here (backend side):

* User authentication.
* Metadata storage.
* Thumbnail generation.

Completion criteria

A test client can create an account, authenticate, create a project, upload a large media file, list it and download it again through the API, and cannot reach another user's resources.
⸻

PHASE 2 — WEB APPLICATION

Objectives

Build the complete professional web interface on top of the shared backend.

Stage 2A — Design system and dashboard (formerly phase 2)

Objectives

Build the professional application interface.

Tasks

* Design premium dark interface.
* Add light theme.
* Create navigation system.
* Create responsive layouts.
* Create dashboard.
* Create project cards.
* Create recent projects.
* Create media library interface.
* Create notifications.
* Create settings interface.
* Create reusable components.

Completion criteria

All navigation and interface components must work.

Stage 2B — Projects and media library on the web (web part of the former phase 3)

Tasks

* User authentication screens.
* Project creation.
* Project deletion.
* Project duplication.
* Automatic saving.
* Project history.
* Media import.
* Media organization.
* Folder management.
* Metadata display and editing.
* Thumbnails in the media library.

Completion criteria

Users must be able to create, save, close and reopen projects without losing data.
⸻

PHASE 3 — NATIVE iOS APPLICATION

Objectives

Build the native iOS application, designed first for iPhone, as a second client of the shared backend. It is a separate Swift/SwiftUI codebase; the Next.js application is not converted into an iOS application.

Prerequisites

* Stage 1B (accounts, authentication, projects and media API).
* Decisions listed as open points in DEC-014 (minimum iOS version, repository layout, authentication mechanism, local persistence).

Tasks

* Xcode project with a modular structure: core modules (API client, authentication, persistence, media) and feature modules.
* Native SwiftUI interface following iOS conventions, iPhone first.
* Sign-in and account management with the shared account system; credentials in the Keychain.
* Projects list and project details from the shared backend.
* Media capture and import from the camera and the photo library (PhotosUI), with the required permissions and privacy declarations.
* Media library browsing and upload with background transfers.
* Local storage of projects and media for offline use.
* Accessibility (VoiceOver, Dynamic Type) and support of light and dark appearance.
* Unit tests (XCTest or Swift Testing) and UI tests (XCUITest).
* Continuous integration on macOS runners.

Completion criteria

On a real iPhone, a user can sign in with the same account as on the web, see the same projects, import a photo or video from the device and find it in the web application's media library.
⸻

PHASE 4 — MULTI-DEVICE SYNCHRONIZATION

Objectives

Keep accounts, projects, media libraries, history and versions consistent between the iOS and web applications, including offline work.

Tasks

* Common user accounts and sessions on several devices.
* Shared projects and media libraries.
* Project history and versions, stored on the backend.
* Change log on the backend based on the editing operations of the non-destructive model (ARCHITECTURE.md, sections 2.5 and 8).
* Optimistic concurrency: each change carries the version it is based on.
* Conflict detection and resolution policy per object type, without silent data loss.
* Offline queue of pending changes on iOS, replayed in order after reconnection; idempotent operations.
* Resumable, checksum-verified media transfers.
* Change notifications to open clients (real-time channel) and to iOS in the background (push notifications).
* Access control on every synchronized resource; protection of data in transit and at rest.

Completion criteria

A change made on one device appears on the other; changes made offline are applied after reconnection; simultaneous changes to the same element produce a reported conflict and no data loss. Verified by automated tests across the web client, the iOS client and the backend.
⸻

PHASE 5 — PHOTO, VIDEO AND AUDIO STUDIOS

Objectives

Build the creative studios. The web application provides the complete studios for large screens. The iOS application provides the subset adapted to iPhone, defined for each studio before its development starts. Edits use the shared, platform-neutral operation model so they open identically on both applications.

Platform notes

* Web: Canvas, WebGL, WebGPU, WebAssembly, Web Workers; FFmpeg on the backend or FFmpeg.wasm where appropriate.
* iOS: Core Image, Metal and AVFoundation on the device.
* Backend: FFmpeg and OpenCV for renders and exports.
* For each operation, results must be equivalent across web, iOS and backend; this is tested.

Stage 5A — Professional Photo Studio (formerly phase 4)

Objectives

Build the first complete editing engine.

Tasks

Basic editing

* Crop.
* Rotate.
* Resize.
* Exposure.
* Contrast.
* Highlights.
* Shadows.
* White balance.
* Saturation.
* Vibrance.
* Sharpness.

Advanced editing

* Layers.
* Masks.
* Brushes.
* RGB curves.
* HSL.
* Color wheels.
* LUT support.
* Local adjustments.
* Selection tools.
* Before and after comparison.

AI editing

* Background removal.
* Object removal.
* Image restoration.
* Noise reduction.
* Super-resolution.
* Face restoration.
* Smart retouching.

Processing

* Non-destructive editing.
* Undo and redo.
* History.
* Export engine.

Completion criteria

All implemented operations must produce real, verifiable image modifications.

Stage 5B — Professional Video Studio (formerly phase 5)

Objectives

Build a functional nonlinear video editor.

Tasks

* Video import.
* Video playback.
* Multitrack timeline.
* Clip trimming.
* Split.
* Move clips.
* Audio tracks.
* Transitions.
* Keyframes.
* Effects.
* Video transformations.
* Timeline zoom.
* Markers.
* Undo and redo.
* Automatic saving.

Advanced capabilities

* Stabilization.
* Scene detection.
* Motion tracking.
* Background removal.
* Subtitle generation.
* Automatic silence detection.
* Intelligent reframing.

Export

* MP4.
* MOV.
* WebM.
* Resolution settings.
* Frame rate settings.
* Bitrate settings.

Completion criteria

The editor must generate valid playable video files using real processing engines.

Stage 5C — Audio Studio (formerly phase 6)

Objectives

Provide professional audio processing and synchronization.

Tasks

* Audio import.
* Waveform visualization.
* Multitrack audio editing.
* Equalizer.
* Compression.
* Limiter.
* Noise reduction.
* Voice enhancement.
* BPM detection.
* Beat detection.
* Music synchronization.
* Audio extraction.

Completion criteria

Audio operations must produce measurable and audible results.

Stage 5D — Advanced post-production (formerly phase 11)

Objectives

Reach professional post-production standards.

Tasks

* Advanced color grading.
* RGB curves.
* Color wheels.
* LUT management.
* HDR workflows where supported.
* Video scopes.
* Advanced masking.
* Motion tracking.
* Stabilization.
* Advanced audio processing.
* Professional export presets.

Completion criteria

Verify image quality, video quality and export reliability.
⸻

PHASE 6 — ARTIFICIAL INTELLIGENCE AND ADVANCED PROCESSING

Objectives

Establish the AI execution infrastructure and the AI studios for both applications.

Platform notes

* Backend and external providers for heavy models.
* Web: ONNX Runtime and Transformers.js where appropriate.
* iOS: Core ML for on-device models where appropriate.
* Licenses of every model are verified for each platform where it runs (AI_MODELS.md).

Stage 6A — AI infrastructure (formerly phase 7)

Objectives

Establish the common AI execution infrastructure.

Tasks

* AI model registry.
* Model manager.
* Model downloading.
* Model installation.
* Model versioning.
* Hardware detection.
* GPU compatibility.
* Model execution adapters.
* Processing queues.
* Task monitoring.
* Cancellation.
* Error recovery.
* License tracking.

Integrations

* ONNX Runtime.
* Transformers.js.
* OpenCV.
* ComfyUI.
* Local models.
* Optional external providers.

Completion criteria

The application must execute real AI models and report their actual execution status.

Stage 6B — AI image generation (formerly phase 8)

Objectives

Build the complete image generation studio.

Tasks

* Text-to-image.
* Image-to-image.
* Inpainting.
* Outpainting.
* Style transfer.
* Reference images.
* Composition control.
* Multiple variations.
* Image enhancement.
* Generation history.
* Prompt management.

Completion criteria

Users must be able to generate and save real images using compatible AI models.

Stage 6C — AI video generation (formerly phase 9)

Objectives

Integrate advanced video generation capabilities.

Tasks

* Text-to-video.
* Image-to-video.
* Video extension.
* Image animation.
* First and last frame controls.
* Motion controls.
* Style controls.
* Generation history.
* Video enhancement.

Completion criteria

Generation must be connected to an actual compatible model or provider.

Stage 6D — AI Creative Director (formerly phase 10)

Objectives

Create the central intelligent assistant.

Tasks

* Natural language understanding.
* Media analysis.
* User instruction interpretation.
* Tool selection.
* Processing plans.
* Parameter validation.
* Execution approval.
* Tool orchestration.
* Progress monitoring.
* Result verification.
* Error reporting.
* Operation history.

Advanced capabilities

* Automatic photo enhancement.
* Automatic video editing.
* Music synchronization.
* Intelligent color matching.
* Automatic scene selection.
* Creative recommendations.

Completion criteria

The assistant must control actual application functions through validated tools.
⸻

PHASE 7 — TESTS, SECURITY AND DEPLOYMENT

Objectives

Prepare both applications and the backend for real users. Testing and security work also happen in every earlier phase; this phase covers the release-level work.

Stage 7A — Optimization and deployment (formerly phase 12)

Tasks

* Performance profiling.
* Memory optimization.
* GPU optimization.
* Large file testing.
* Browser compatibility.
* Mobile compatibility.
* iPhone device and iOS version compatibility.
* Security audit.
* Automated testing.
* Error monitoring.
* Docker deployment.
* Production configuration.
* Backup strategy.
* Documentation.

Completion criteria

The application must pass its critical functional, performance and security tests.

Stage 7B — iOS distribution

Tasks

* App Store Connect configuration, signing and provisioning.
* TestFlight beta testing.
* Privacy declarations (privacy manifest, App Store privacy details) and permission texts.
* App Store review requirements (account deletion, sign-in requirements, content rules for generative AI).
* Crash and error reporting for the iOS application.

Completion criteria

The iOS application is distributed through TestFlight, then the App Store, against the production backend.
⸻

DEVELOPMENT PRIORITIES

The mandatory development order is:

1. Common technical foundation (stage 1A completed; stage 1B shared backend services next).
2. Web application (design system, dashboard, projects and media library).
3. Native iOS application.
4. Multi-device synchronization.
5. Photo, video and audio studios (Photo Studio, Video Studio, Audio Studio, advanced post-production).
6. Artificial intelligence and advanced processing (AI infrastructure, image generation, video generation, AI Creative Director).
7. Tests, security and deployment (release level; tests and security are also required in every phase).

Phases 2 and 3 can progress in parallel once stage 1B is done. Synchronization (phase 4) requires both clients to reach the shared project and media API.
⸻

GLOBAL DEVELOPMENT RULES

* Never mark incomplete functionality as completed.
* Never create fake AI processing.
* Never use placeholder functionality as a final implementation.
* Never delete existing working features without authorization.
* Test each module before proceeding.
* Preserve backward compatibility where possible.
* Document all important architectural decisions.
* Maintain a changelog.
* Update this roadmap when project scope changes.
* Never present the iOS application, the web application or synchronization as functional before their real functionality is tested.

FINAL OBJECTIVE

Deliver a complete, professional, modular and scalable AI creative platform, as a native iOS application and a complete web application sharing accounts, projects and media, with genuine photo editing, video editing, AI generation and advanced post-production capabilities.
