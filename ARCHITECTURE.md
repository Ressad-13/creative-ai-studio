CREATIVE AI STUDIO — SOFTWARE ARCHITECTURE

1. PROJECT OVERVIEW

Creative AI Studio is a professional, modular, AI-powered creative platform for photo editing, video editing, image generation, video generation and multimedia post-production.

The product is built as two complementary applications that share one backend (TECHNICAL_DECISIONS.md, DEC-014):

* A native iOS application, designed first for iPhone.
* A complete web application, used from desktop browsers and mobile browsers.

Both applications use the same user accounts, projects and media libraries, synchronized through the shared backend.

This document describes the target architecture. It is not a statement of what exists. The implemented state is recorded in PROJECT_STATUS.md: today only the web foundation and the backend foundation exist, and the iOS application and synchronization have not started.

The application must provide professional creative tools through a unified product experience.

The architecture must prioritize:

* Modularity
* Performance
* Scalability
* Open-source technologies
* Local processing
* Privacy
* Non-destructive editing
* Real AI processing

2. APPLICATION ARCHITECTURE

Use a modular monolithic architecture initially, for the backend and inside each application.

Overview

* Web application (Next.js) and iOS application (Swift/SwiftUI) are two separate clients with separate codebases. They share no user interface code.
* They share the backend, its API contract and the data model: accounts, projects, media, editing operations and versions.
* Large media files go to object storage; the backend stores metadata and authorizes access.
* Every client talks only to the versioned backend API. No client accesses the database, Redis or object storage credentials directly.

2.1 Web Application

Technologies

* Next.js
* React
* TypeScript (strict)
* Tailwind CSS
* Zustand
* TanStack Query

Responsibilities

* Complete professional interface for large screens: full creative studios (photo, video, audio, color grading, AI generation), media library, project management, settings.
* Responsive layouts that remain usable in mobile browsers for essential functions (DEC-008).
* Browser processing where appropriate (Canvas, WebGL, WebGPU, WebAssembly, Web Workers).
* Calls the backend API through the typed service layer (src/services/api); never holds secrets.

The web application is not packaged as an iOS application: the native iOS application is a separate client.

2.2 iOS Application

Technologies

* Swift
* SwiftUI
* Native iOS frameworks where relevant: PhotosUI and Photos (media library access), AVFoundation (capture, playback, video), Core Image and Metal (image processing), Core ML (on-device models), background URLSession (large transfers), push notifications.

Responsibilities

* Native iOS interface, designed first for iPhone, following iOS conventions.
* Capture and import of photos and videos from the camera and the photo library, with the user's permission.
* Access to native capabilities (camera, photo library, sharing, files, notifications).
* Creative tools adapted to a phone screen. The exact feature scope of each studio on iOS is defined per studio in ROADMAP.md.
* Local storage of projects and pending changes so the application works offline and resumes synchronization after a disconnection.
* Synchronization with the user's account, projects and media libraries through the backend.

Structure

* Modular: feature modules (for example Projects, Media Library, Photo Studio) on top of shared core modules (API client, authentication, persistence, synchronization, media processing).
* The API client is generated from, or checked against, the backend's OpenAPI contract.

2.3 Shared Backend

Technologies

* Python
* FastAPI
* PostgreSQL
* Redis
* Celery or an equivalent background job system
* S3-compatible object storage for media (MinIO as a possible self-hosted option)

Responsibilities

* One secure API for both applications.
* Accounts, authentication and authorization.
* Projects, media metadata, editing operations, versions and history.
* Media storage: authorization of uploads and downloads, large-file support, thumbnails and previews.
* Background processing (rendering, exports, AI tasks) with progress, cancellation and error reporting.
* Synchronization: change log, conflict detection and change notifications.

Structure

* Layers: core, api, schemas, services, infrastructure (as in the current foundation).
* Operational endpoints at the root (/health, /health/live, /health/ready); feature endpoints under /api/v1.

2.4 Common API

* REST over HTTPS, JSON, versioned under /api/v1. The OpenAPI schema produced by FastAPI is the contract for both clients; the TypeScript and Swift types are generated from it or tested against it.
* Backward compatibility: published iOS versions stay installed for a long time and cannot be updated instantly, so breaking changes require a new API version and a documented deprecation period.
* Authentication: one account system for both clients. The token and session mechanism is to be decided (see TECHNICAL_DECISIONS.md, DEC-014 open points); credentials are never stored in plain text on the device (Keychain on iOS).
* Authorization on every request: a user only reaches their own resources or resources explicitly shared with them.
* Large files: clients upload and download media directly to and from object storage through short-lived URLs issued by the backend, with resumable transfers. The API process does not stream large media.
* Errors: the existing JSON error format ({"error": {"code", "message"}}).
* Change notifications: a real-time channel for open clients (WebSocket or server-sent events) and push notifications for iOS in the background.

2.5 Synchronization

Scope

* Common user accounts.
* Common projects and media libraries.
* Project history and versions.
* Synchronization of changes between iOS and the web.
* Conflict handling and recovery after a disconnection.
* Data protection and access control.

Principles

* The backend is the source of truth. Each client keeps a local copy and a queue of pending changes.
* Edits are recorded as operations of the non-destructive editing model (section 8), not as rewritten files. An operation carries a stable identifier, the project version it is based on and its author device, so it can be applied exactly once and replayed after a reconnection.
* Each change is sent with the version it is based on. The backend accepts it, or reports a conflict when another change touched the same element in the meantime.
* Conflicts are never resolved by silently discarding work: non-overlapping changes are merged, overlapping changes are kept as distinct versions or shown to the user for a decision. The exact policy per object type is an open point (DEC-014).
* Original media are immutable; new renders and exports are new files. Media transfers are resumable and verified with checksums.
* After a disconnection, a client sends its queued changes in order, then fetches the changes it missed since its last known version.
* Every synchronization request is authenticated and authorized like any other API request.

2.6 Processing

Processing environments, as in section 10, now include the iOS device:

* Browser processing (web application).
* On-device processing on iPhone (iOS application).
* Backend processing.
* Optional external AI processing.

An edit must give the same result whichever client displays it. Final renders and exports are therefore defined by the platform-neutral operation model, and the equivalence of results between web, iOS and backend must be tested.

2.7 AI Infrastructure

* ONNX Runtime
* Transformers.js (web)
* Core ML (iOS, on-device models)
* ComfyUI
* Local AI models
* Optional external AI providers

Model integrations stay behind adapters on each platform and on the backend, independent of the user interface.

3. MAIN APPLICATION MODULES

Create independent modules:

1. Dashboard
2. Photo Studio
3. Video Studio
4. Image Generation
5. Video Generation
6. Audio Studio
7. Color Grading
8. AI Creative Director
9. Media Library
10. Project Management
11. AI Model Manager
12. Export Center
13. Settings

Each module must have independent components, services, types and tests.

The web application provides every module. The iOS application provides the modules and the subset of features defined for it in ROADMAP.md (phase 3 and phase 5); both rely on the same backend services.

4. PHOTO ENGINE

The Photo Engine must support:

* Image import and export
* Layers
* Masks
* Cropping
* Transformations
* Exposure adjustments
* White balance
* RGB curves
* HSL adjustments
* Color grading
* LUT support
* Sharpening
* Noise reduction
* Background removal
* Object removal
* Image restoration
* Super-resolution
* AI retouching
* Non-destructive editing

Implement an Identity Lock mode to preserve faces, physical appearance, clothing and other protected image regions.

5. VIDEO ENGINE

The Video Engine must support:

* Multitrack timeline
* Video and audio tracks
* Clip trimming
* Splitting
* Transitions
* Keyframes
* Effects
* Masks
* Audio synchronization
* Color correction
* Stabilization
* Video processing
* Professional export

Use FFmpeg for real media processing.

6. AI GENERATION ENGINE

Support extensible model adapters for:

* Text-to-image
* Image-to-image
* Inpainting
* Outpainting
* Text-to-video
* Image-to-video
* Image restoration
* Background replacement
* AI enhancement

Model integrations must remain independent of the frontend.

7. AI CREATIVE DIRECTOR

Implement a central AI orchestration system.

Responsibilities:

* Understand natural language instructions.
* Analyze user media.
* Select appropriate processing tools.
* Generate execution plans.
* Validate tool parameters.
* Request confirmation for sensitive or costly actions.
* Execute real operations.
* Monitor task progress.
* Report errors accurately.
* Maintain operation history.

Never simulate successful AI processing.

8. NON-DESTRUCTIVE EDITING

Original files must never be overwritten during editing.

Use an operation-based editing system.

Every operation should include:

* Operation ID
* Operation type
* Parameters
* Target media
* Processing engine
* Execution status
* Timestamp

Support:

* Undo
* Redo
* History
* Reordering operations
* Disabling operations
* Project versioning

Use processing graphs where appropriate.

9. MEDIA MANAGEMENT

Support:

* Media import
* Media metadata
* Thumbnails
* Preview generation
* Project organization
* Folders
* Search
* Tags
* Automatic saving
* Version history
* Media export

Use PostgreSQL for structured metadata and object storage for large media files.

The media library is shared by the web and iOS applications (section 2.5).

10. PROCESSING ARCHITECTURE

Use four processing environments:

Browser Processing

Canvas, WebGPU, WebAssembly and Web Workers.

On-device Processing (iOS)

Core Image, Metal, AVFoundation and Core ML.

Backend Processing

Python, FFmpeg, OpenCV and background workers.

External AI Processing

Optional GPU services and external AI providers.

Automatically select an appropriate processing environment based on hardware capabilities and task requirements.

11. PERFORMANCE REQUIREMENTS

* Never block the main UI thread.
* Use background workers.
* Implement caching.
* Use progressive previews.
* Manage GPU resources.
* Monitor memory consumption.
* Support task cancellation.
* Support interrupted task recovery.
* Use optimized rendering.
* Handle large files safely.

12. SECURITY AND PRIVACY

* Secure authentication, shared by the web and iOS applications.
* Authorization checks on every API request, including synchronization.
* Secure storage of credentials on devices (Keychain on iOS).
* Encryption in transit (HTTPS) for every client.
* Validate uploaded files.
* Protect user projects.
* Keep API secrets on the backend.
* Isolate user data.
* Obtain permission before sending media to external AI services.
* Support secure media deletion.
* Audit model and codec licenses.

13. TESTING

Use:

* Vitest
* Playwright
* Pytest
* XCTest or Swift Testing, and XCUITest (iOS application)

Test:

* Photo operations
* Video operations
* AI model execution
* Media imports
* Export quality
* Project persistence
* Undo and redo
* Error recovery
* Performance
* Security
* Synchronization between web and iOS, conflicts and offline recovery
* Equivalence of edit results between web, iOS and backend

A feature is complete only when its real functionality has been tested.

14. DEVELOPMENT PRINCIPLES

Before implementing any module:

1. Inspect the existing codebase.
2. Understand existing dependencies.
3. Preserve working functionality.
4. Design the module architecture.
5. Implement the processing engine.
6. Connect the user interface.
7. Add error handling.
8. Add tests.
9. Verify actual results.
10. Update documentation.

Never create fake functionality or non-functional interface controls.

15. LONG-TERM OBJECTIVE

Build a professional all-in-one creative platform, available as a native iOS application and a complete web application sharing the same accounts, projects and media, capable of delivering advanced photo editing, video editing, generative AI and multimedia post-production.

The platform must remain modular and extensible so that new processing engines and AI models can be integrated without rebuilding the entire application.
