# Creative AI Studio — Feature Catalog and Functional Specification

Last updated: 2026-12-06.

This document is the functional specification and the single catalog of the features of Creative AI Studio (DEC-015). It lists what the product must do. **It is not a statement of what exists.** The real state of the code is the Status column below and PROJECT_STATUS.md: today only the foundation features (section 2) exist.

Related documents: PRODUCT_REQUIREMENTS.md (product goals, users, scope and economics), ARCHITECTURE.md (how the features are built), ROADMAP.md (when), AI_MODELS.md (which models), COMPETITIVE_BENCHMARK.md (market references), TECHNICAL_DECISIONS.md (decisions), PROJECT_STATUS.md (real state).

## 0. How to read this catalog

Each feature is one table row with these columns:

| Column | Meaning |
| --- | --- |
| ID | Unique, permanent identifier: domain code and number (for example PHO-012). An ID is never reused, even if the feature is removed. |
| Feature | What the user or the system can do. Rows taken from the original specification keep their original wording. |
| Platforms | Where the feature is delivered: WEB (Next.js application), IOS (native Swift/SwiftUI application, iPhone first), API (shared FastAPI backend: storage, jobs, server processing). |
| Priority | P0: required for the first public release (MVP) of the web and iOS applications. P1: required for the complete professional product. P2: advanced or differentiating feature. P3: exploratory or later; depends on uncertain technology, licensing or demand. |
| Complexity | Indicative size, to be re-estimated with the team: S (days), M (one to three weeks), L (one to two months), XL (more than two months or research needed). |
| Dependencies | IDs of the features that must exist first. Stage-level prerequisites are in ROADMAP.md. |
| Phase | ROADMAP.md stage where the feature is delivered first (1A to 7C). |
| Status | Real state: COMPLETED (code exists and tests pass, evidence in section 26), IN_PROGRESS (partly implemented, evidence in section 26), NOT_STARTED (no code). A planned feature is always NOT_STARTED. |

Rules:

* The status of a feature changes only after its real verification, recorded in section 26 and in PROJECT_STATUS.md.
* IOS in the Platforms column of a studio feature is the proposed iPhone scope. The final iOS scope of each studio is DEC-014 open point 9, decided before the studio's stage starts.
* Rows marked "(added 2026-12-06)" are new in the catalog revision of 2026-12-06. Every feature of the original specification is kept.
* Adding, removing or reprioritizing a feature updates this file, ROADMAP.md when a stage changes, and the totals below (checked by scripts/check_docs.py).

## 1. Summary

Total features: 503.

| Priority | Features |
| --- | --- |
| P0 | 109 |
| P1 | 201 |
| P2 | 148 |
| P3 | 45 |

| Status | Features |
| --- | --- |
| COMPLETED | 20 |
| IN_PROGRESS | 36 |
| NOT_STARTED | 447 |

Features per domain and priority:

| Domain | Section | P0 | P1 | P2 | P3 | Total |
| --- | --- | --- | --- | --- | --- | --- |
| FND — Foundation (stage 1A, implemented) | 2 | 14 | 0 | 0 | 0 | 14 |
| ACC — Accounts, identity and access | 3 | 9 | 3 | 3 | 0 | 15 |
| DSH — Dashboard | 4 | 8 | 10 | 2 | 0 | 20 |
| PRJ — Project management, history and versions | 5 | 11 | 4 | 2 | 1 | 18 |
| MED — Media library, import and transfer | 6 | 8 | 11 | 6 | 0 | 25 |
| SYN — Multi-device synchronization | 7 | 10 | 5 | 0 | 1 | 16 |
| COL — Collaboration | 8 | 0 | 0 | 7 | 5 | 12 |
| CLD — Cloud, storage and processing infrastructure | 9 | 10 | 4 | 1 | 1 | 16 |
| PHO — Photo Studio | 10 | 20 | 39 | 36 | 4 | 99 |
| VID — Video Studio | 11 | 0 | 34 | 25 | 10 | 69 |
| AUD — Audio Studio | 12 | 0 | 16 | 10 | 2 | 28 |
| CLR — Color Grading Studio | 13 | 0 | 4 | 9 | 2 | 15 |
| AIG — AI Image Generation | 14 | 0 | 7 | 8 | 3 | 18 |
| AIV — AI Video Generation | 15 | 0 | 0 | 7 | 5 | 12 |
| AGT — AI Creative Director and agents | 16 | 0 | 11 | 5 | 1 | 17 |
| AUT — Automations | 17 | 0 | 2 | 5 | 3 | 10 |
| MDL — AI model management and execution | 18 | 0 | 10 | 5 | 0 | 15 |
| EXP — Export Center | 19 | 7 | 11 | 7 | 0 | 25 |
| PRO — Professional tools | 20 | 0 | 4 | 2 | 5 | 11 |
| PRF — Performance Management | 21 | 3 | 8 | 3 | 0 | 14 |
| UIX — Interfaces, accessibility and localization | 22 | 3 | 9 | 1 | 2 | 15 |
| SEC — Security, privacy and trust | 23 | 6 | 3 | 1 | 0 | 10 |
| BIL — Plans, billing and usage | 24 | 0 | 6 | 3 | 0 | 9 |

Features per roadmap stage and priority:

| Stage | P0 | P1 | P2 | P3 | Total |
| --- | --- | --- | --- | --- | --- |
| 1A | 13 | 0 | 0 | 0 | 13 |
| 1B | 25 | 4 | 4 | 0 | 33 |
| 2A | 8 | 11 | 1 | 0 | 20 |
| 2B | 14 | 16 | 6 | 1 | 37 |
| 3 | 5 | 3 | 1 | 2 | 11 |
| 4A | 10 | 6 | 0 | 1 | 17 |
| 4B | 0 | 0 | 7 | 5 | 12 |
| 5A | 27 | 48 | 27 | 2 | 104 |
| 5B | 0 | 40 | 27 | 6 | 73 |
| 5C | 0 | 16 | 11 | 2 | 29 |
| 5D | 0 | 4 | 14 | 8 | 26 |
| 6A | 0 | 14 | 6 | 0 | 20 |
| 6B | 0 | 11 | 20 | 5 | 36 |
| 6C | 0 | 0 | 7 | 5 | 12 |
| 6D | 0 | 11 | 5 | 4 | 20 |
| 6E | 0 | 1 | 5 | 3 | 9 |
| 7A | 6 | 10 | 4 | 1 | 21 |
| 7B | 1 | 0 | 0 | 0 | 1 |
| 7C | 0 | 6 | 3 | 0 | 9 |

## 1.1 Product definition

Creative AI Studio is an all-in-one professional creative platform combining:

* Professional photo editing.
* Professional video editing.
* AI image generation.
* AI video generation.
* Advanced photo restoration.
* Advanced video post-production.
* Audio processing.
* Color grading.
* AI creative assistance.
* Media and project management.

It is delivered as two complementary applications, a native iOS application (Swift/SwiftUI, iPhone first) and a complete web application (Next.js), which share one backend, one account system and the same projects and media (DEC-014).

The application must provide genuine working functionality.

All tools must be connected to real processing engines.

## 2. FND — Foundation (stage 1A, implemented)

These are the only capabilities that exist in the codebase today. Each COMPLETED or IN_PROGRESS row has its evidence in section 26.

### Implemented foundation

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FND-001 | Web application shell with responsive navigation (sidebar on large screens, drawer on mobile). | WEB | P0 | M | — | 1A | COMPLETED |
| FND-002 | Module pages that display the real status of each module (no fake feature). | WEB | P0 | M | FND-001 | 1A | COMPLETED |
| FND-003 | Real 404 response for unknown pages. | WEB | P0 | S | — | 1A | COMPLETED |
| FND-004 | Dashboard display of the live backend status, with loading, timeout, error and retry states. | WEB, API | P0 | M | FND-005 | 1A | COMPLETED |
| FND-005 | Health endpoints /health/live, /health/ready and /health. | API | P0 | M | — | 1A | COMPLETED |
| FND-006 | PostgreSQL and Redis connectivity checks, cached and executed once at a time. | API | P0 | M | FND-005 | 1A | COMPLETED |
| FND-007 | Security headers on web pages and API responses. | WEB, API | P0 | S | — | 1A | COMPLETED |
| FND-008 | Restricted CORS policy (explicit origins, GET, Content-Type only). | API | P0 | S | — | 1A | COMPLETED |
| FND-009 | Validated API base URL; a production web build fails without NEXT_PUBLIC_API_URL. | WEB | P0 | S | — | 1A | COMPLETED |
| FND-010 | JSON error responses for API errors. | API | P0 | S | — | 1A | COMPLETED |
| FND-011 | Docker Compose development stack (PostgreSQL 17, Redis 7, backend). | API | P0 | M | — | 1A | COMPLETED |
| FND-012 | Hash-locked Python dependencies and dependency vulnerability audit. | API | P0 | M | — | 1A | COMPLETED |
| FND-013 | Continuous integration (frontend, minimum Node.js version, backend, dependency audit, integration). | WEB, API | P0 | L | — | 1A | COMPLETED |
| FND-014 | Design tokens and base interface components (dark theme). | WEB | P0 | M | — | 2A | IN_PROGRESS |

## 3. ACC — Accounts, identity and access

One account works on the web and on iOS (DEC-014). The backend part belongs to stage 1B; the web screens to stage 2B; the iOS screens to phase 3.

### Accounts and authentication

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ACC-001 | Account creation with email and password. | WEB, IOS, API | P0 | M | CLD-001 | 1B | IN_PROGRESS |
| ACC-002 | Sign-in and sign-out on the web and on iOS. | WEB, IOS, API | P0 | M | ACC-001 | 1B | IN_PROGRESS |
| ACC-003 | Session and token management for browser and native clients (renewal, revocation). | WEB, IOS, API | P0 | L | ACC-002 | 1B | IN_PROGRESS |
| ACC-004 | Secure storage of credentials on iOS in the Keychain. | IOS | P0 | S | ACC-003 | 3 | NOT_STARTED |
| ACC-005 | Email address verification. | WEB, IOS, API | P0 | S | ACC-001 | 1B | IN_PROGRESS |
| ACC-006 | Password reset. | WEB, IOS, API | P0 | S | ACC-001 | 1B | IN_PROGRESS |
| ACC-007 | Sign in with Apple. | WEB, IOS, API | P1 | M | ACC-003 | 1B | NOT_STARTED |
| ACC-008 | Other identity providers (to be chosen). | WEB, IOS, API | P2 | M | ACC-003 | 1B | NOT_STARTED |
| ACC-009 | Multi-factor authentication. | WEB, IOS, API | P2 | M | ACC-003 | 1B | NOT_STARTED |
| ACC-010 | Account deletion from inside each application, with deletion of the user's data. | WEB, IOS, API | P0 | M | ACC-002 | 1B | IN_PROGRESS |
| ACC-011 | Profile and preferences shared between devices. | WEB, IOS, API | P1 | S | ACC-002, SYN-001 | 4A | NOT_STARTED |
| ACC-012 | List of signed-in devices and sessions, with remote sign-out. | WEB, IOS, API | P2 | M | ACC-003 | 1B | NOT_STARTED |
| ACC-013 | Export of the user's personal data. | WEB, IOS, API | P1 | M | ACC-002 | 1B | NOT_STARTED |
| ACC-014 | Protection of sign-in against brute force (rate limiting, lockout). | API | P0 | S | ACC-002 | 1B | COMPLETED |
| ACC-015 | Authorization of every resource: owned by a user or explicitly shared. | API | P0 | M | ACC-002 | 1B | IN_PROGRESS |
## 4. DSH — Dashboard

### Features

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DSH-001 | Create new project. | WEB, IOS | P0 | S | PRJ-001 | 2A | NOT_STARTED |
| DSH-002 | Open existing project. | WEB, IOS | P0 | S | PRJ-001 | 2A | NOT_STARTED |
| DSH-003 | Import media. | WEB, IOS | P0 | S | MED-016 | 2A | NOT_STARTED |
| DSH-004 | Display recent projects. | WEB, IOS | P0 | S | PRJ-001 | 2A | IN_PROGRESS |
| DSH-005 | Display project thumbnails. | WEB, IOS | P0 | S | CLD-006 | 2A | IN_PROGRESS |
| DSH-006 | Search projects. | WEB, IOS | P1 | S | PRJ-001 | 2A | NOT_STARTED |
| DSH-007 | Filter projects. | WEB, IOS | P1 | S | PRJ-001 | 2A | NOT_STARTED |
| DSH-008 | Organize projects. | WEB, IOS | P1 | S | PRJ-001 | 2A | NOT_STARTED |
| DSH-009 | Display processing jobs. | WEB, IOS | P1 | S | CLD-005 | 2A | NOT_STARTED |
| DSH-010 | Display storage usage. | WEB, IOS | P1 | S | CLD-007 | 2A | NOT_STARTED |
| DSH-011 | Display available AI models. | WEB, IOS | P2 | S | MDL-001 | 6A | NOT_STARTED |
| DSH-012 | Display system performance. | WEB | P2 | S | PRJ-001 | 2A | NOT_STARTED |
| DSH-013 | Display notifications. | WEB, IOS | P1 | S | PRJ-001 | 2A | NOT_STARTED |

### Interactions

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DSH-014 | Drag and drop media. | WEB | P1 | S | MED-016 | 2B | NOT_STARTED |
| DSH-015 | Open projects. | WEB, IOS | P0 | S | PRJ-001 | 2B | NOT_STARTED |
| DSH-016 | Duplicate projects. | WEB, IOS | P1 | S | PRJ-001 | 2B | NOT_STARTED |
| DSH-017 | Rename projects. | WEB, IOS | P0 | S | PRJ-001 | 2B | NOT_STARTED |
| DSH-018 | Delete projects. | WEB, IOS | P0 | S | PRJ-001 | 2B | NOT_STARTED |
| DSH-019 | Create folders. | WEB, IOS | P1 | S | PRJ-001 | 2B | NOT_STARTED |
| DSH-020 | Search media. | WEB, IOS | P1 | S | MED-001 | 2B | NOT_STARTED |

## 5. PRJ — Project management, history and versions

### Features

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PRJ-001 | Create projects. | WEB, IOS, API | P0 | M | ACC-015 | 1B | IN_PROGRESS |
| PRJ-002 | Rename projects. | WEB, IOS, API | P0 | S | ACC-015 | 2B | IN_PROGRESS |
| PRJ-003 | Duplicate projects. | WEB, IOS, API | P1 | M | ACC-015 | 2B | IN_PROGRESS |
| PRJ-004 | Delete projects. | WEB, IOS, API | P0 | S | ACC-015 | 2B | IN_PROGRESS |
| PRJ-005 | Automatic saving. | WEB, IOS, API | P0 | M | PRJ-001 | 2B | NOT_STARTED |
| PRJ-006 | Project versioning. | WEB, IOS, API | P0 | L | PRJ-001 | 2B | IN_PROGRESS |
| PRJ-007 | Undo and redo. | WEB, IOS, API | P0 | M | PRJ-013 | 2B | IN_PROGRESS |
| PRJ-008 | Project recovery. | WEB, IOS, API | P0 | M | PRJ-005 | 2B | NOT_STARTED |
| PRJ-009 | Media linking. | WEB, IOS, API | P0 | M | MED-016 | 2B | IN_PROGRESS |
| PRJ-010 | Project backup. | API | P1 | M | ACC-015 | 7A | NOT_STARTED |
| PRJ-011 | Project import. | WEB, IOS, API | P2 | M | ACC-015 | 2B | NOT_STARTED |
| PRJ-012 | Project export. | WEB, IOS, API | P2 | M | ACC-015 | 2B | NOT_STARTED |

### History and versions (added 2026-12-06)

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PRJ-013 | Non-destructive edit model: every edit is a platform-neutral operation stored with the project. | WEB, IOS, API | P0 | XL | PRJ-001 | 1B | IN_PROGRESS |
| PRJ-014 | Project history: list of changes with time, author and device. | WEB, IOS, API | P0 | M | PRJ-006 | 2B | IN_PROGRESS |
| PRJ-015 | Restore a previous version. | WEB, IOS, API | P0 | M | PRJ-014 | 2B | IN_PROGRESS |
| PRJ-016 | Named versions (snapshots). | WEB, IOS, API | P1 | S | PRJ-006 | 2B | IN_PROGRESS |
| PRJ-017 | Trash with restore for deleted projects. | WEB, IOS, API | P1 | S | PRJ-006 | 2B | IN_PROGRESS |
| PRJ-018 | Project templates. | WEB, IOS, API | P3 | M | PRJ-006 | 2B | NOT_STARTED |

Projects must remain recoverable after browser refreshes and interrupted sessions.

On iOS, projects must also remain recoverable after the application is closed or terminated by the system.

## 6. MED — Media library, import and transfer

### Features

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| MED-001 | Image library. | WEB, IOS, API | P0 | S | MED-016 | 2B | IN_PROGRESS |
| MED-002 | Video library. | WEB, IOS, API | P1 | S | MED-016 | 2B | NOT_STARTED |
| MED-003 | Audio library. | WEB, IOS, API | P1 | S | MED-016 | 2B | NOT_STARTED |
| MED-004 | Folder management. | WEB, IOS, API | P1 | S | MED-016 | 2B | NOT_STARTED |
| MED-005 | Tags. | WEB, IOS, API | P1 | S | MED-016 | 2B | NOT_STARTED |
| MED-006 | Search. | WEB, IOS, API | P1 | M | MED-016 | 2B | NOT_STARTED |
| MED-007 | Filters. | WEB, IOS, API | P1 | S | MED-016 | 2B | IN_PROGRESS |
| MED-008 | Sorting. | WEB, IOS, API | P1 | S | MED-016 | 2B | NOT_STARTED |
| MED-009 | Thumbnails. | WEB, IOS, API | P0 | S | CLD-006 | 2B | IN_PROGRESS |
| MED-010 | Metadata. | WEB, IOS, API | P1 | S | MED-016 | 2B | IN_PROGRESS |
| MED-011 | Favorites. | WEB, IOS, API | P2 | S | MED-016 | 2B | NOT_STARTED |
| MED-012 | Duplicate detection. | WEB, IOS, API | P2 | M | MED-016 | 2B | NOT_STARTED |
| MED-013 | Storage management. | WEB, IOS, API | P1 | S | CLD-007 | 2B | NOT_STARTED |
| MED-014 | Import history. | WEB, IOS, API | P2 | S | MED-016 | 2B | NOT_STARTED |
| MED-015 | Export history. | WEB, IOS, API | P2 | S | MED-016 | 2B | NOT_STARTED |

### Import and transfer (added 2026-12-06)

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| MED-016 | Direct, resumable upload of large media to object storage. | WEB, IOS, API | P0 | L | CLD-003, CLD-004 | 1B | IN_PROGRESS |
| MED-017 | Checksum verification of every transferred file. | WEB, IOS, API | P0 | S | MED-016 | 1B | IN_PROGRESS |
| MED-018 | Import from the iPhone photo library (PhotosUI), with the required permissions. | IOS | P0 | M | MED-016 | 3 | NOT_STARTED |
| MED-019 | Photo and video capture with the iPhone camera. | IOS | P1 | M | MED-016 | 3 | NOT_STARTED |
| MED-020 | Import from the Files app. | IOS | P1 | S | MED-016 | 3 | NOT_STARTED |
| MED-021 | Share extension: send media from other iOS apps. | IOS | P2 | M | MED-016 | 3 | NOT_STARTED |
| MED-022 | Background uploads and downloads on iOS. | IOS | P0 | M | MED-016 | 3 | NOT_STARTED |
| MED-023 | Support of iPhone formats HEIC and HEVC (import, preview, export). | WEB, IOS, API | P0 | L | CLD-006 | 3 | NOT_STARTED |
| MED-024 | Support of Apple ProRes and Log video. | WEB, IOS, API | P2 | L | CLD-006 | 5B | NOT_STARTED |
| MED-025 | Media deletion, including removal from object storage. | WEB, IOS, API | P0 | S | CLD-003 | 1B | IN_PROGRESS |
## 7. SYN — Multi-device synchronization

Planned in ROADMAP.md phase 4 (stage 4A). The backend is the source of truth (ARCHITECTURE.md, section 2.5).

### Synchronization

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SYN-001 | Same account, projects and media libraries on every device. | WEB, IOS, API | P0 | L | ACC-002, PRJ-001, MED-016 | 4A | NOT_STARTED |
| SYN-002 | Backend change log based on the editing operations. | WEB, IOS, API | P0 | XL | PRJ-013 | 4A | NOT_STARTED |
| SYN-003 | Optimistic concurrency: each change carries the version it is based on. | WEB, IOS, API | P0 | L | SYN-002 | 4A | NOT_STARTED |
| SYN-004 | Conflict detection without silent data loss. | WEB, IOS, API | P0 | L | SYN-002 | 4A | NOT_STARTED |
| SYN-005 | Conflict resolution interface (keep mine, keep theirs, keep both). | WEB, IOS, API | P1 | M | SYN-004 | 4A | NOT_STARTED |
| SYN-006 | Offline editing on iOS with a queue of pending changes. | IOS, API | P0 | XL | SYN-002 | 4A | NOT_STARTED |
| SYN-007 | Ordered, idempotent replay of pending changes after reconnection. | WEB, IOS, API | P0 | L | SYN-006 | 4A | NOT_STARTED |
| SYN-008 | Synchronization status indicator (synced, pending, conflict, error). | WEB, IOS, API | P0 | S | SYN-001 | 4A | NOT_STARTED |
| SYN-009 | Continue editing on another device from the latest synchronized state. | WEB, IOS, API | P0 | M | SYN-002 | 4A | NOT_STARTED |
| SYN-010 | Identical rendering of synchronized edits on the web, on iOS and on the backend. | WEB, IOS, API | P0 | XL | PRJ-013 | 4A | NOT_STARTED |
| SYN-011 | Real-time change notifications to open clients. | WEB, IOS, API | P1 | M | SYN-001 | 4A | NOT_STARTED |
| SYN-012 | Background push notifications on iOS (APNs). | IOS, API | P1 | M | SYN-001 | 4A | NOT_STARTED |
| SYN-013 | Download of project media for offline use, within a storage limit. | IOS | P1 | M | SYN-001 | 4A | NOT_STARTED |
| SYN-014 | Author and device shown for each synchronized change. | WEB, IOS, API | P1 | S | PRJ-014 | 4A | NOT_STARTED |
| SYN-015 | Access control checked on every synchronized resource. | API | P0 | M | ACC-015 | 4A | NOT_STARTED |
| SYN-016 | Read-only offline access to recent projects in the web application. | WEB | P3 | L | SYN-001 | 4A | NOT_STARTED |

## 8. COL — Collaboration

Planned in ROADMAP.md stage 4B, after synchronization. Not part of the first release.

### Collaboration

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| COL-001 | Read-only share link for a project or a media file. | WEB, IOS, API | P2 | M | ACC-015 | 4B | NOT_STARTED |
| COL-002 | Invitation of collaborators with roles (owner, editor, viewer). | WEB, IOS, API | P2 | L | ACC-015 | 4B | NOT_STARTED |
| COL-003 | Revocation of shared access. | WEB, IOS, API | P2 | S | COL-002 | 4B | NOT_STARTED |
| COL-004 | Comments on images. | WEB, IOS, API | P2 | M | COL-002 | 4B | NOT_STARTED |
| COL-005 | Time-coded comments on video and audio. | WEB, IOS, API | P2 | M | COL-002 | 4B | NOT_STARTED |
| COL-006 | Notifications for comments and mentions. | WEB, IOS, API | P2 | M | COL-002 | 4B | NOT_STARTED |
| COL-007 | Activity feed per project. | WEB, IOS, API | P2 | M | PRJ-014 | 4B | NOT_STARTED |
| COL-008 | Review and approval status. | WEB, IOS, API | P3 | M | COL-002 | 4B | NOT_STARTED |
| COL-009 | Presence of collaborators. | WEB, IOS, API | P3 | M | COL-002 | 4B | NOT_STARTED |
| COL-010 | Simultaneous real-time co-editing. | WEB, IOS, API | P3 | XL | COL-002, SYN-004 | 4B | NOT_STARTED |
| COL-011 | Team workspaces and shared libraries. | WEB, IOS, API | P3 | L | COL-002 | 4B | NOT_STARTED |
| COL-012 | Shared brand kits (fonts, colors, LUTs, presets). | WEB, IOS, API | P3 | M | COL-002 | 4B | NOT_STARTED |

## 9. CLD — Cloud, storage and processing infrastructure

### Infrastructure

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CLD-001 | Versioned API under /api/v1, described by an OpenAPI contract. | API | P0 | M | — | 1B | COMPLETED |
| CLD-002 | Generated or contract-tested TypeScript and Swift API clients. | WEB, IOS, API | P0 | M | CLD-001 | 1B | IN_PROGRESS |
| CLD-003 | S3-compatible object storage for media files. | API | P0 | L | — | 1B | NOT_STARTED |
| CLD-004 | Short-lived signed URLs for uploads and downloads. | API | P0 | M | CLD-003 | 1B | IN_PROGRESS |
| CLD-005 | Background job queue with progress, cancellation and retry. | API | P0 | L | — | 1B | COMPLETED |
| CLD-006 | Background generation of thumbnails, previews and proxies. | API | P0 | M | CLD-005 | 1B | IN_PROGRESS |
| CLD-007 | Storage quotas and usage reporting per user. | API | P1 | M | CLD-003 | 1B | NOT_STARTED |
| CLD-008 | API rate limiting and abuse protection. | API | P0 | M | CLD-001 | 1B | COMPLETED |
| CLD-009 | Database schema migrations. | API | P0 | S | — | 1B | COMPLETED |
| CLD-010 | Trash and retention policy for deleted media. | API | P1 | M | CLD-003 | 1B | NOT_STARTED |
| CLD-011 | Server-side video rendering for exports. | API | P1 | L | CLD-005 | 5B | NOT_STARTED |
| CLD-012 | GPU workers for AI processing. | API | P1 | XL | CLD-005 | 6A | NOT_STARTED |
| CLD-013 | Content delivery network for media. | API | P2 | M | — | 1B | NOT_STARTED |
| CLD-014 | Backups of the database and of object storage, with restore tests. | API | P0 | M | — | 7A | NOT_STARTED |
| CLD-015 | Production monitoring, logs and alerts. | API | P0 | M | — | 7A | NOT_STARTED |
| CLD-016 | Choice of data storage region. | API | P3 | L | — | 7A | NOT_STARTED |

## 10. PHO — Photo Studio

Platforms: the web provides the complete studio; IOS marks the target iPhone subset, to be confirmed before stage 5A (DEC-014, open point 9).

### 3.1 Image Management

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PHO-001 | Import JPEG. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-002 | Import PNG. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-003 | Import WebP. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-004 | Import TIFF where supported. | WEB, IOS | P2 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-005 | Import RAW through compatible decoding engines. | WEB, IOS | P2 | L | PRJ-013 | 5A | NOT_STARTED |
| PHO-006 | Import HEIC (default iPhone format). | WEB, IOS | P0 | M | PRJ-013, CLD-006 | 5A | NOT_STARTED |
| PHO-007 | Export JPEG. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-008 | Export PNG. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-009 | Export WebP. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-010 | Export TIFF where supported. | WEB, IOS | P2 | S | PRJ-013 | 5A | NOT_STARTED |

### 3.2 Basic Editing

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PHO-011 | Crop. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-012 | Rotate. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-013 | Resize. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-014 | Flip. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-015 | Perspective correction. | WEB, IOS | P1 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-016 | Exposure. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-017 | Contrast. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-018 | Brightness. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-019 | Highlights. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-020 | Shadows. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-021 | Whites. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-022 | Blacks. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-023 | Temperature. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-024 | Tint. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-025 | Saturation. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-026 | Vibrance. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-027 | Sharpness. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-028 | Clarity. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-029 | Texture. | WEB, IOS | P2 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-030 | Vignette. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-031 | Grain. | WEB, IOS | P2 | S | PRJ-013 | 5A | NOT_STARTED |

### 3.3 Advanced Color Tools

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PHO-032 | RGB histogram. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-033 | RGB curves. | WEB, IOS | P1 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-034 | Individual channel curves. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-035 | HSL controls. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-036 | Color wheels. | WEB, IOS | P2 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-037 | Selective color. | WEB, IOS | P2 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-038 | White balance. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-039 | LUT import. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-040 | LUT application. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-041 | Color profile management. | WEB, IOS | P1 | L | PRJ-013 | 5A | NOT_STARTED |
| PHO-042 | Before and after comparison. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |

### 3.4 Layer System

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PHO-043 | Create layers. | WEB, IOS | P1 | L | PRJ-013 | 5A | NOT_STARTED |
| PHO-044 | Delete layers. | WEB, IOS | P1 | S | PHO-043 | 5A | NOT_STARTED |
| PHO-045 | Rename layers. | WEB, IOS | P2 | S | PHO-043 | 5A | NOT_STARTED |
| PHO-046 | Duplicate layers. | WEB, IOS | P1 | S | PHO-043 | 5A | NOT_STARTED |
| PHO-047 | Reorder layers. | WEB, IOS | P1 | S | PHO-043 | 5A | NOT_STARTED |
| PHO-048 | Change opacity. | WEB, IOS | P1 | S | PHO-043 | 5A | NOT_STARTED |
| PHO-049 | Blend modes. | WEB, IOS | P2 | M | PHO-043 | 5A | NOT_STARTED |
| PHO-050 | Layer masks. | WEB, IOS | P1 | M | PHO-043 | 5A | NOT_STARTED |
| PHO-051 | Group layers. | WEB, IOS | P2 | S | PHO-043 | 5A | NOT_STARTED |
| PHO-052 | Lock layers. | WEB, IOS | P2 | S | PHO-043 | 5A | NOT_STARTED |
| PHO-053 | Hide layers. | WEB, IOS | P1 | S | PHO-043 | 5A | NOT_STARTED |
| PHO-054 | Show layers. | WEB, IOS | P1 | S | PHO-043 | 5A | NOT_STARTED |

### 3.5 Selection and Masking

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PHO-055 | Brush selection. | WEB, IOS | P1 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-056 | Eraser. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-057 | Rectangular selection. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-058 | Elliptical selection. | WEB, IOS | P2 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-059 | Polygon selection. | WEB, IOS | P2 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-060 | Subject selection. | WEB, IOS | P1 | L | MDL-001 | 5A | NOT_STARTED |
| PHO-061 | Background selection. | WEB, IOS | P1 | M | MDL-001 | 5A | NOT_STARTED |
| PHO-062 | Sky selection. | WEB, IOS | P2 | M | MDL-001 | 5A | NOT_STARTED |
| PHO-063 | Face selection. | WEB, IOS | P2 | M | MDL-001 | 5A | NOT_STARTED |
| PHO-064 | Hair selection. | WEB, IOS | P2 | L | MDL-001 | 5A | NOT_STARTED |
| PHO-065 | Mask refinement. | WEB, IOS | P2 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-066 | Feathering. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |
| PHO-067 | Mask inversion. | WEB, IOS | P1 | S | PRJ-013 | 5A | NOT_STARTED |

### 3.6 Professional Retouching

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PHO-068 | Spot removal. | WEB, IOS | P1 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-069 | Clone brush. | WEB, IOS | P2 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-070 | Healing brush. | WEB, IOS | P1 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-071 | Skin correction. | WEB, IOS | P2 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-072 | Blemish removal. | WEB, IOS | P2 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-073 | Eye enhancement. | WEB, IOS | P3 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-074 | Teeth correction. | WEB, IOS | P3 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-075 | Local color correction. | WEB, IOS | P2 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-076 | Selective sharpening. | WEB, IOS | P2 | M | PRJ-013 | 5A | NOT_STARTED |
| PHO-077 | Selective noise reduction. | WEB, IOS | P2 | M | PRJ-013 | 5A | NOT_STARTED |

### 3.7 AI Photo Tools

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PHO-078 | Background removal. | WEB, IOS, API | P1 | L | MDL-001, MDL-006 | 5A | NOT_STARTED |
| PHO-079 | Background replacement. | WEB, IOS, API | P2 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |
| PHO-080 | Object removal. | WEB, IOS, API | P1 | L | MDL-001, MDL-006 | 5A | NOT_STARTED |
| PHO-081 | Object replacement. | WEB, IOS, API | P2 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |
| PHO-082 | Generative fill. | WEB, IOS, API | P2 | XL | MDL-001, MDL-006 | 6B | NOT_STARTED |
| PHO-083 | Inpainting. | WEB, IOS, API | P2 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |
| PHO-084 | Outpainting. | WEB, IOS, API | P2 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |
| PHO-085 | Image restoration. | WEB, IOS, API | P2 | L | MDL-001, MDL-006 | 5A | NOT_STARTED |
| PHO-086 | Face restoration. | WEB, IOS, API | P2 | L | MDL-001, MDL-006 | 5A | NOT_STARTED |
| PHO-087 | Super-resolution. | WEB, IOS, API | P1 | L | MDL-001, MDL-006 | 5A | NOT_STARTED |
| PHO-088 | Denoising. | WEB, IOS, API | P1 | L | MDL-001, MDL-006 | 5A | NOT_STARTED |
| PHO-089 | Deblurring. | WEB, IOS, API | P2 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |
| PHO-090 | Colorization. | WEB, IOS, API | P3 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |
| PHO-091 | Smart relighting. | WEB, IOS, API | P3 | XL | MDL-001, MDL-006 | 6B | NOT_STARTED |
| PHO-092 | Image-to-image transformation. | WEB, IOS, API | P2 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |

### 3.8 Identity Lock

Create an Identity Lock system.

Users must be able to protect:

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PHO-093 | Facial identity. | WEB, IOS, API | P1 | XL | MDL-001 | 6B | NOT_STARTED |
| PHO-094 | Facial proportions. | WEB, IOS, API | P2 | L | PHO-093 | 6B | NOT_STARTED |
| PHO-095 | Body morphology. | WEB, IOS, API | P2 | XL | PHO-093 | 6B | NOT_STARTED |
| PHO-096 | Pose. | WEB, IOS, API | P2 | L | PHO-093 | 6B | NOT_STARTED |
| PHO-097 | Clothing. | WEB, IOS, API | P2 | L | PHO-093 | 6B | NOT_STARTED |
| PHO-098 | Selected objects. | WEB, IOS, API | P1 | L | PHO-093 | 6B | NOT_STARTED |
| PHO-099 | Background regions. | WEB, IOS, API | P1 | L | PHO-093 | 6B | NOT_STARTED |

AI operations must respect protected areas.

Display a comparison between the original and processed image.

Never silently alter protected areas.

## 11. VID — Video Studio

Platforms: the web provides the complete editor; IOS marks the target iPhone subset, to be confirmed before stage 5B (DEC-014, open point 9).

### 4.1 Video Import

Support compatible formats including:

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| VID-001 | MP4. | WEB, IOS, API | P1 | M | MED-016 | 5B | NOT_STARTED |
| VID-002 | MOV. | WEB, IOS, API | P1 | M | MED-016 | 5B | NOT_STARTED |
| VID-003 | WebM. | WEB, IOS, API | P2 | M | MED-016 | 5B | NOT_STARTED |
| VID-004 | AVI where supported. | WEB, IOS, API | P3 | M | MED-016 | 5B | NOT_STARTED |
| VID-005 | MKV where supported. | WEB, IOS, API | P3 | M | MED-016 | 5B | NOT_STARTED |

Check actual codec compatibility independently of file extensions.

### 4.2 Timeline

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| VID-006 | Video playback and scrubbing (added 2026-12-06). | WEB, IOS | P1 | L | CLD-006 | 5B | NOT_STARTED |
| VID-007 | Multiple video tracks. | WEB, IOS | P1 | L | VID-006, PRJ-013 | 5B | NOT_STARTED |
| VID-008 | Multiple audio tracks. | WEB, IOS | P1 | M | VID-007 | 5B | NOT_STARTED |
| VID-009 | Clip insertion. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-010 | Clip deletion. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-011 | Clip duplication. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-012 | Clip movement. | WEB, IOS | P1 | M | VID-007 | 5B | NOT_STARTED |
| VID-013 | Clip trimming. | WEB, IOS | P1 | M | VID-007 | 5B | NOT_STARTED |
| VID-014 | Split. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-015 | Ripple delete. | WEB, IOS | P2 | M | VID-007 | 5B | NOT_STARTED |
| VID-016 | Snap. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-017 | Timeline zoom. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-018 | Timeline scrolling. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-019 | Markers. | WEB, IOS | P2 | S | VID-007 | 5B | NOT_STARTED |
| VID-020 | Track locking. | WEB, IOS | P2 | S | VID-007 | 5B | NOT_STARTED |
| VID-021 | Track visibility. | WEB, IOS | P2 | S | VID-007 | 5B | NOT_STARTED |
| VID-022 | Track grouping. | WEB, IOS | P3 | M | VID-007 | 5B | NOT_STARTED |
| VID-023 | Clip grouping. | WEB, IOS | P3 | M | VID-007 | 5B | NOT_STARTED |
| VID-024 | Undo. | WEB, IOS | P1 | M | PRJ-013 | 5B | NOT_STARTED |
| VID-025 | Redo. | WEB, IOS | P1 | M | PRJ-013 | 5B | NOT_STARTED |

### 4.3 Clip Controls

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| VID-026 | Position. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-027 | Scale. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-028 | Rotation. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-029 | Opacity. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-030 | Crop. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-031 | Speed. | WEB, IOS | P1 | M | VID-007 | 5B | NOT_STARTED |
| VID-032 | Reverse playback where supported. | WEB, IOS | P2 | M | VID-007 | 5B | NOT_STARTED |
| VID-033 | Volume. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-034 | Audio fade. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-035 | Video fade. | WEB, IOS | P1 | S | VID-007 | 5B | NOT_STARTED |
| VID-036 | Keyframes. | WEB, IOS | P2 | L | VID-007 | 5B | NOT_STARTED |

### 4.4 Transitions

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| VID-037 | Fade in. | WEB, IOS | P1 | M | VID-007 | 5B | NOT_STARTED |
| VID-038 | Fade out. | WEB, IOS | P1 | M | VID-007 | 5B | NOT_STARTED |
| VID-039 | Cross dissolve. | WEB, IOS | P1 | M | VID-007 | 5B | NOT_STARTED |
| VID-040 | Wipe. | WEB, IOS | P2 | M | VID-007 | 5B | NOT_STARTED |
| VID-041 | Zoom. | WEB, IOS | P2 | M | VID-007 | 5B | NOT_STARTED |
| VID-042 | Blur. | WEB, IOS | P2 | M | VID-007 | 5B | NOT_STARTED |
| VID-043 | Custom transitions. | WEB, IOS | P3 | L | VID-007 | 5B | NOT_STARTED |

Transitions must produce real rendered results.

### 4.5 Video Effects

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| VID-044 | Blur. | WEB, IOS | P2 | M | VID-007 | 5B | NOT_STARTED |
| VID-045 | Sharpen. | WEB, IOS | P2 | M | VID-007 | 5B | NOT_STARTED |
| VID-046 | Exposure. | WEB, IOS | P1 | M | VID-007 | 5B | NOT_STARTED |
| VID-047 | Contrast. | WEB, IOS | P1 | M | VID-007 | 5B | NOT_STARTED |
| VID-048 | Saturation. | WEB, IOS | P1 | M | VID-007 | 5B | NOT_STARTED |
| VID-049 | Color adjustment. | WEB, IOS | P1 | M | VID-007 | 5B | NOT_STARTED |
| VID-050 | Vignette. | WEB, IOS | P2 | M | VID-007 | 5B | NOT_STARTED |
| VID-051 | Film grain. | WEB, IOS | P3 | M | VID-007 | 5B | NOT_STARTED |
| VID-052 | Stabilization. | WEB, IOS | P2 | L | VID-007 | 5D | NOT_STARTED |
| VID-053 | Chroma key. | WEB, IOS | P2 | M | VID-007 | 5B | NOT_STARTED |
| VID-054 | Masks. | WEB, IOS | P2 | L | VID-007 | 5D | NOT_STARTED |
| VID-055 | Background removal. | WEB, IOS, API | P2 | XL | VID-007, MDL-001 | 5B | NOT_STARTED |
| VID-056 | Motion tracking. | WEB, IOS | P2 | XL | VID-007 | 5D | NOT_STARTED |
| VID-057 | Object tracking. | WEB, IOS | P2 | XL | VID-007, MDL-001 | 5D | NOT_STARTED |
| VID-058 | Video compositing. | WEB, IOS | P2 | L | VID-007 | 5B | NOT_STARTED |

### 4.6 AI Video Tools

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| VID-059 | Automatic scene detection. | WEB, IOS, API | P2 | L | VID-007, MDL-001 | 5B | NOT_STARTED |
| VID-060 | Automatic silence detection. | WEB, IOS, API | P1 | M | VID-007, MDL-001 | 5B | NOT_STARTED |
| VID-061 | Automatic subtitles. | WEB, IOS, API | P1 | L | VID-007, AUD-022 | 5B | NOT_STARTED |
| VID-062 | Subtitle translation. | WEB, IOS, API | P2 | L | VID-007, AUD-022 | 5B | NOT_STARTED |
| VID-063 | Smart reframing. | WEB, IOS, API | P2 | L | VID-007, MDL-001 | 5B | NOT_STARTED |
| VID-064 | Automatic highlight detection. | WEB, IOS, API | P3 | L | VID-007, MDL-001 | 6D | NOT_STARTED |
| VID-065 | Background removal. | WEB, IOS, API | P2 | XL | VID-007, MDL-001 | 5B | NOT_STARTED |
| VID-066 | Subject tracking. | WEB, IOS, API | P2 | XL | VID-007, MDL-001 | 5D | NOT_STARTED |
| VID-067 | Motion analysis. | WEB, IOS, API | P3 | L | VID-007, MDL-001 | 5D | NOT_STARTED |
| VID-068 | Automatic clip selection. | WEB, IOS, API | P3 | L | VID-007, MDL-001 | 6D | NOT_STARTED |
| VID-069 | Automatic editing. | WEB, IOS, API | P3 | XL | AGT-009 | 6D | NOT_STARTED |

## 12. AUD — Audio Studio

### Features

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AUD-001 | Audio import. | WEB, IOS, API | P1 | S | MED-016 | 5C | NOT_STARTED |
| AUD-002 | Audio extraction. | WEB, IOS, API | P1 | S | MED-016 | 5C | NOT_STARTED |
| AUD-003 | Waveform visualization. | WEB, IOS | P1 | M | PRJ-013 | 5C | NOT_STARTED |
| AUD-004 | Audio trimming. | WEB, IOS | P1 | S | PRJ-013 | 5C | NOT_STARTED |
| AUD-005 | Audio splitting. | WEB, IOS | P1 | S | PRJ-013 | 5C | NOT_STARTED |
| AUD-006 | Audio mixing. | WEB, IOS | P1 | L | PRJ-013 | 5C | NOT_STARTED |
| AUD-007 | Volume automation. | WEB, IOS | P2 | M | PRJ-013 | 5C | NOT_STARTED |
| AUD-008 | Equalizer. | WEB, IOS | P2 | M | PRJ-013 | 5C | NOT_STARTED |
| AUD-009 | Compressor. | WEB, IOS | P2 | M | PRJ-013 | 5C | NOT_STARTED |
| AUD-010 | Limiter. | WEB, IOS | P2 | M | PRJ-013 | 5C | NOT_STARTED |
| AUD-011 | Noise reduction. | WEB, IOS | P1 | M | PRJ-013 | 5C | NOT_STARTED |
| AUD-012 | Voice enhancement. | WEB, IOS | P1 | L | PRJ-013 | 5C | NOT_STARTED |
| AUD-013 | Reverb. | WEB, IOS | P3 | M | PRJ-013 | 5C | NOT_STARTED |
| AUD-014 | Normalization. | WEB, IOS | P1 | S | PRJ-013 | 5C | NOT_STARTED |
| AUD-015 | Fade in. | WEB, IOS | P1 | S | PRJ-013 | 5C | NOT_STARTED |
| AUD-016 | Fade out. | WEB, IOS | P1 | S | PRJ-013 | 5C | NOT_STARTED |
| AUD-017 | BPM detection. | WEB, IOS | P2 | M | PRJ-013 | 5C | NOT_STARTED |
| AUD-018 | Beat detection. | WEB, IOS | P2 | M | PRJ-013 | 5C | NOT_STARTED |
| AUD-019 | Silence detection. | WEB, IOS | P1 | M | PRJ-013 | 5C | NOT_STARTED |
| AUD-020 | Audio synchronization. | WEB, IOS | P2 | L | PRJ-013 | 5C | NOT_STARTED |
| AUD-021 | Voice-over recording on iPhone (added 2026-12-06). | IOS | P2 | M | PRJ-013 | 5C | NOT_STARTED |

### AI Audio Processing

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AUD-022 | Speech recognition. | WEB, IOS, API | P1 | L | MDL-001, MDL-006 | 5C | NOT_STARTED |
| AUD-023 | Voice isolation. | WEB, IOS, API | P2 | L | MDL-001, MDL-006 | 5C | NOT_STARTED |
| AUD-024 | Music separation. | WEB, IOS, API | P2 | L | MDL-001, MDL-006 | 5C | NOT_STARTED |
| AUD-025 | Noise removal. | WEB, IOS, API | P1 | L | MDL-001, MDL-006 | 5C | NOT_STARTED |
| AUD-026 | Automatic transcription. | WEB, IOS, API | P1 | L | AUD-022 | 5C | NOT_STARTED |
| AUD-027 | Subtitle generation. | WEB, IOS, API | P1 | L | AUD-022 | 5C | NOT_STARTED |
| AUD-028 | Audio classification. | WEB, IOS, API | P3 | M | MDL-001, MDL-006 | 5C | NOT_STARTED |

## 13. CLR — Color Grading Studio

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CLR-001 | Primary correction. | WEB, IOS | P1 | M | PRJ-013 | 5D | NOT_STARTED |
| CLR-002 | Secondary correction. | WEB, IOS | P2 | L | PRJ-013 | 5D | NOT_STARTED |
| CLR-003 | RGB curves. | WEB, IOS | P1 | M | PRJ-013 | 5D | NOT_STARTED |
| CLR-004 | Color wheels. | WEB, IOS | P2 | M | PRJ-013 | 5D | NOT_STARTED |
| CLR-005 | HSL. | WEB, IOS | P1 | M | PRJ-013 | 5D | NOT_STARTED |
| CLR-006 | Selective color. | WEB, IOS | P2 | M | PRJ-013 | 5D | NOT_STARTED |
| CLR-007 | LUT library. | WEB, IOS | P2 | M | PRJ-013 | 5D | NOT_STARTED |
| CLR-008 | Custom LUT import. | WEB, IOS | P1 | M | PRJ-013 | 5D | NOT_STARTED |
| CLR-009 | Skin tone protection. | WEB, IOS | P3 | L | PRJ-013 | 5D | NOT_STARTED |
| CLR-010 | Color matching. | WEB, IOS | P2 | L | PRJ-013 | 5D | NOT_STARTED |
| CLR-011 | Exposure scopes. | WEB | P2 | M | PRJ-013 | 5D | NOT_STARTED |
| CLR-012 | Waveform. | WEB | P2 | M | PRJ-013 | 5D | NOT_STARTED |
| CLR-013 | Vectorscope. | WEB | P2 | M | PRJ-013 | 5D | NOT_STARTED |
| CLR-014 | RGB parade. | WEB | P2 | M | PRJ-013 | 5D | NOT_STARTED |
| CLR-015 | HDR workflows where supported. | WEB, IOS | P3 | XL | PRJ-013 | 5D | NOT_STARTED |

All color adjustments must be previewable and reversible.

## 14. AIG — AI Image Generation

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AIG-001 | Text-to-image. | WEB, IOS, API | P1 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-002 | Image-to-image. | WEB, IOS, API | P1 | M | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-003 | Image references. | WEB, IOS, API | P2 | M | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-004 | Style references. | WEB, IOS, API | P2 | M | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-005 | Multiple variations. | WEB, IOS, API | P1 | S | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-006 | Prompt library. | WEB, IOS, API | P2 | S | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-007 | Negative prompts where supported. | WEB, IOS, API | P2 | S | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-008 | Aspect ratio controls. | WEB, IOS, API | P1 | S | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-009 | Resolution controls. | WEB, IOS, API | P1 | S | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-010 | Seed management. | WEB, IOS, API | P2 | S | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-011 | Inpainting. | WEB, IOS, API | P2 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-012 | Outpainting. | WEB, IOS, API | P2 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-013 | Composition controls. | WEB, IOS, API | P3 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-014 | Pose controls. | WEB, IOS, API | P3 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-015 | Depth controls. | WEB, IOS, API | P3 | L | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-016 | Image enhancement. | WEB, IOS, API | P2 | M | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-017 | Generation history. | WEB, IOS, API | P1 | S | MDL-001, MDL-006 | 6B | NOT_STARTED |
| AIG-018 | Cost or credit estimate shown before any paid generation (added 2026-12-06). | WEB, IOS, API | P1 | S | MDL-008 | 6B | NOT_STARTED |

Every generation must use a real compatible model or provider.

## 15. AIV — AI Video Generation

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AIV-001 | Text-to-video. | WEB, IOS, API | P2 | XL | MDL-001, MDL-006, CLD-012 | 6C | NOT_STARTED |
| AIV-002 | Image-to-video. | WEB, IOS, API | P2 | XL | MDL-001, MDL-006, CLD-012 | 6C | NOT_STARTED |
| AIV-003 | First-frame conditioning. | WEB, IOS, API | P2 | L | MDL-001, MDL-006, CLD-012 | 6C | NOT_STARTED |
| AIV-004 | Last-frame conditioning. | WEB, IOS, API | P3 | L | MDL-001, MDL-006, CLD-012 | 6C | NOT_STARTED |
| AIV-005 | Video extension. | WEB, IOS, API | P3 | L | MDL-001, MDL-006, CLD-012 | 6C | NOT_STARTED |
| AIV-006 | Image animation. | WEB, IOS, API | P2 | L | MDL-001, MDL-006, CLD-012 | 6C | NOT_STARTED |
| AIV-007 | Motion controls. | WEB, IOS, API | P3 | L | MDL-001, MDL-006, CLD-012 | 6C | NOT_STARTED |
| AIV-008 | Camera movement controls where supported. | WEB, IOS, API | P3 | L | MDL-001, MDL-006, CLD-012 | 6C | NOT_STARTED |
| AIV-009 | Duration controls. | WEB, IOS, API | P2 | S | MDL-001, MDL-006, CLD-012 | 6C | NOT_STARTED |
| AIV-010 | Resolution controls. | WEB, IOS, API | P2 | S | MDL-001, MDL-006, CLD-012 | 6C | NOT_STARTED |
| AIV-011 | Generation history. | WEB, IOS, API | P2 | S | MDL-001, MDL-006, CLD-012 | 6C | NOT_STARTED |
| AIV-012 | Result variations. | WEB, IOS, API | P3 | M | MDL-001, MDL-006, CLD-012 | 6C | NOT_STARTED |

Display model limitations before execution.

## 16. AGT — AI Creative Director and agents

The AI Creative Director is the central assistant.

### Capabilities

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AGT-001 | Understand natural language instructions. | WEB, IOS, API | P1 | XL | MDL-001, MDL-006 | 6D | NOT_STARTED |
| AGT-002 | Analyze images. | WEB, IOS, API | P1 | L | AGT-001 | 6D | NOT_STARTED |
| AGT-003 | Analyze videos. | WEB, IOS, API | P2 | XL | AGT-001 | 6D | NOT_STARTED |
| AGT-004 | Analyze audio. | WEB, IOS, API | P2 | L | AGT-001 | 6D | NOT_STARTED |
| AGT-005 | Identify subjects and objects. | WEB, IOS, API | P1 | L | AGT-001 | 6D | NOT_STARTED |
| AGT-006 | Recommend editing operations. | WEB, IOS, API | P2 | L | AGT-001 | 6D | NOT_STARTED |
| AGT-007 | Generate processing plans. | WEB, IOS, API | P1 | L | AGT-001 | 6D | NOT_STARTED |
| AGT-008 | Select compatible tools. | WEB, IOS, API | P1 | L | AGT-001 | 6D | NOT_STARTED |
| AGT-009 | Execute validated tool calls. | WEB, IOS, API | P1 | XL | AGT-001 | 6D | NOT_STARTED |
| AGT-010 | Monitor processing tasks. | WEB, IOS, API | P1 | M | CLD-005 | 6D | NOT_STARTED |
| AGT-011 | Verify results. | WEB, IOS, API | P1 | L | AGT-001 | 6D | NOT_STARTED |
| AGT-012 | Explain errors. | WEB, IOS, API | P1 | M | AGT-001 | 6D | NOT_STARTED |
| AGT-013 | Maintain operation history. | WEB, IOS, API | P1 | M | PRJ-014 | 6D | NOT_STARTED |

Example Commands

“Make this photo look like a professional studio portrait.”
“Remove the background without changing the person.”
“Create a cinematic color grade.”
“Edit this video to the rhythm of the music.”
“Create a vertical social media video.”
“Remove silent sections from this recording.”

Execution Rules

* Validate every command.
* Validate operation parameters.
* Request confirmation for destructive actions.
* Request confirmation for paid processing.
* Preserve original media.
* Report actual execution status.
* Never fabricate results.

### Agents (added 2026-12-06)

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AGT-014 | Specialized agents (photo, video, audio, color) using the same validated tool layer. | WEB, IOS, API | P2 | L | AGT-009 | 6D | NOT_STARTED |
| AGT-015 | Multi-step agent workflows with approval checkpoints. | WEB, IOS, API | P2 | L | AGT-009 | 6D | NOT_STARTED |
| AGT-016 | Time and cost estimate included in every processing plan. | WEB, IOS, API | P1 | M | AGT-009, MDL-008 | 6D | NOT_STARTED |
| AGT-017 | Voice instructions on iPhone. | IOS, API | P3 | L | AGT-001 | 6D | NOT_STARTED |

## 17. AUT — Automations

Planned in ROADMAP.md stage 6E. Automations run real operations of the studios; they never simulate results.

### Automations

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AUT-001 | Batch processing of several media files with the same operations. | WEB, IOS, API | P1 | L | CLD-005 | 6E | NOT_STARTED |
| AUT-002 | Saved presets for photo, video, audio and color adjustments. | WEB, IOS, API | P1 | M | PRJ-013 | 5A | NOT_STARTED |
| AUT-003 | Reusable recipes: ordered sequences of operations. | WEB, IOS, API | P2 | M | PRJ-013 | 6E | NOT_STARTED |
| AUT-004 | Recipe creation from the edit history. | WEB, IOS, API | P2 | M | PRJ-014 | 6E | NOT_STARTED |
| AUT-005 | Automatic actions on import (transcription, thumbnails, tagging). | WEB, IOS, API | P2 | M | MED-016 | 6E | NOT_STARTED |
| AUT-006 | Automatic tagging of media by content. | WEB, IOS, API | P2 | L | MDL-001 | 6E | NOT_STARTED |
| AUT-007 | Shortcuts and App Intents on iOS. | IOS | P2 | M | CLD-005 | 6E | NOT_STARTED |
| AUT-008 | Scheduled jobs. | WEB, IOS, API | P3 | M | CLD-005 | 6E | NOT_STARTED |
| AUT-009 | Automatic processing of new media in a watched folder or album. | WEB, IOS, API | P3 | L | CLD-005 | 6E | NOT_STARTED |
| AUT-010 | Webhooks and public API for external automation. | API | P3 | L | CLD-001 | 6E | NOT_STARTED |

## 18. MDL — AI model management and execution

Detailed in AI_MODELS.md. Planned in ROADMAP.md stage 6A.

### Model management

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| MDL-001 | AI model registry with capabilities, requirements and versions. | API | P1 | M | CLD-001 | 6A | NOT_STARTED |
| MDL-002 | License status per model and per platform, blocking non-compliant use. | API | P1 | M | MDL-001 | 6A | NOT_STARTED |
| MDL-003 | Model versioning. | API | P1 | M | MDL-001 | 6A | NOT_STARTED |
| MDL-004 | Hardware and GPU capability detection. | WEB, IOS, API | P1 | M | MDL-001 | 6A | NOT_STARTED |
| MDL-005 | Execution adapters: browser (ONNX Runtime, Transformers.js), iOS (Core ML), backend GPU workers, external providers. | WEB, IOS, API | P1 | XL | MDL-001 | 6A | NOT_STARTED |
| MDL-006 | Routing of each task to local or cloud execution by capability, license, privacy and cost. | API | P1 | L | MDL-005, MDL-002 | 6A | NOT_STARTED |
| MDL-007 | External provider adapters with API keys kept on the backend. | API | P1 | M | MDL-005 | 6A | NOT_STARTED |
| MDL-008 | Cost estimate and user confirmation before paid processing. | API | P1 | S | MDL-006 | 6A | NOT_STARTED |
| MDL-009 | Usage metering per user, model and provider. | API | P1 | M | MDL-006 | 6A | NOT_STARTED |
| MDL-010 | Explicit consent before media is sent to an external provider. | WEB, IOS, API | P1 | S | MDL-006 | 6A | NOT_STARTED |
| MDL-011 | Model manager interface. | WEB, IOS | P2 | M | MDL-001 | 6A | NOT_STARTED |
| MDL-012 | Model download and installation for local execution (browser and device). | WEB, IOS | P2 | L | MDL-001 | 6A | NOT_STARTED |
| MDL-013 | Fallback to alternative compatible models. | API | P2 | M | MDL-006 | 6A | NOT_STARTED |
| MDL-014 | Performance benchmarking by hardware configuration. | WEB, IOS, API | P2 | M | MDL-001 | 6A | NOT_STARTED |
| MDL-015 | Offline use of installed local models. | WEB, IOS | P2 | M | MDL-001 | 6A | NOT_STARTED |

## 19. EXP — Export Center

### Image Export

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EXP-001 | JPEG. | WEB, IOS | P0 | S | PRJ-013 | 5A | NOT_STARTED |
| EXP-002 | PNG. | WEB, IOS | P0 | S | PHO-007 | 5A | NOT_STARTED |
| EXP-003 | WebP. | WEB, IOS | P1 | S | PHO-007 | 5A | NOT_STARTED |
| EXP-004 | TIFF where supported. | WEB, IOS | P2 | S | PHO-007 | 5A | NOT_STARTED |
| EXP-005 | Quality control. | WEB, IOS | P0 | S | PHO-007 | 5A | NOT_STARTED |
| EXP-006 | Resolution control. | WEB, IOS | P0 | S | PHO-007 | 5A | NOT_STARTED |
| EXP-007 | Color profile selection. | WEB, IOS | P1 | M | PHO-007 | 5A | NOT_STARTED |

### Video Export

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EXP-008 | MP4. | WEB, IOS, API | P1 | L | VID-007 | 5B | NOT_STARTED |
| EXP-009 | MOV. | WEB, IOS, API | P1 | M | VID-007 | 5B | NOT_STARTED |
| EXP-010 | WebM. | WEB, IOS, API | P2 | M | VID-007 | 5B | NOT_STARTED |
| EXP-011 | Resolution selection. | WEB, IOS, API | P1 | S | VID-007 | 5B | NOT_STARTED |
| EXP-012 | Frame rate. | WEB, IOS, API | P1 | S | VID-007 | 5B | NOT_STARTED |
| EXP-013 | Bitrate. | WEB, IOS, API | P2 | S | VID-007 | 5B | NOT_STARTED |
| EXP-014 | Audio quality. | WEB, IOS, API | P2 | S | VID-007 | 5B | NOT_STARTED |
| EXP-015 | Codec selection based on availability. | WEB, IOS, API | P2 | M | VID-007 | 5B | NOT_STARTED |
| EXP-016 | Export presets. | WEB, IOS, API | P2 | S | VID-007 | 5B | NOT_STARTED |

### Export Management

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| EXP-017 | Export queue. | WEB, IOS, API | P1 | M | CLD-005 | 5A | NOT_STARTED |
| EXP-018 | Progress indicators. | WEB, IOS, API | P0 | S | CLD-005 | 5A | NOT_STARTED |
| EXP-019 | Cancellation. | WEB, IOS, API | P1 | S | CLD-005 | 5A | NOT_STARTED |
| EXP-020 | Error reporting. | WEB, IOS, API | P0 | S | CLD-005 | 5A | NOT_STARTED |
| EXP-021 | Retry. | WEB, IOS, API | P1 | S | CLD-005 | 5A | NOT_STARTED |
| EXP-022 | Export history. | WEB, IOS, API | P2 | S | CLD-005 | 5A | NOT_STARTED |
| EXP-023 | Download management. | WEB, IOS, API | P1 | S | CLD-005 | 5A | NOT_STARTED |
| EXP-024 | Save to the iPhone photo library (added 2026-12-06). | IOS | P0 | S | PHO-007 | 5A | NOT_STARTED |
| EXP-025 | iOS share sheet (added 2026-12-06). | IOS | P1 | S | PHO-007 | 5A | NOT_STARTED |

Never mark an export complete before verifying the resulting file.

## 20. PRO — Professional tools

### Professional tools (added 2026-12-06)

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PRO-001 | Keyboard shortcuts in the web application. | WEB | P1 | M | FND-001 | 2A | NOT_STARTED |
| PRO-002 | Customizable keyboard shortcuts. | WEB | P3 | M | PRJ-013 | 5D | NOT_STARTED |
| PRO-003 | Wide color support (Display P3) on iPhone and in compatible browsers. | WEB, IOS | P1 | L | PRJ-013 | 5A | NOT_STARTED |
| PRO-004 | Preservation of EXIF, IPTC and XMP metadata on export. | WEB, IOS | P1 | M | PHO-007 | 5A | NOT_STARTED |
| PRO-005 | Frame-accurate trimming. | WEB, IOS | P1 | M | VID-007 | 5B | NOT_STARTED |
| PRO-006 | Proxy media for smooth editing of large videos. | WEB, IOS, API | P2 | L | CLD-006 | 5B | NOT_STARTED |
| PRO-007 | Loudness meters (LUFS). | WEB, IOS | P2 | M | PRJ-013 | 5C | NOT_STARTED |
| PRO-008 | Multicam editing. | WEB, IOS | P3 | XL | VID-007 | 5D | NOT_STARTED |
| PRO-009 | Interchange export (EDL, FCPXML). | WEB, IOS | P3 | L | VID-007 | 5D | NOT_STARTED |
| PRO-010 | XMP sidecar compatibility with other photo editors. | WEB, IOS | P3 | M | PRJ-013 | 5D | NOT_STARTED |
| PRO-011 | Apple Pencil support on iPad. | IOS | P3 | M | PRJ-013 | 5D | NOT_STARTED |

## 21. PRF — Performance Management

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PRF-001 | Hardware capability detection. | WEB, IOS | P1 | M | — | 6A | NOT_STARTED |
| PRF-002 | GPU availability detection. | WEB, IOS | P1 | M | — | 6A | NOT_STARTED |
| PRF-003 | WebGPU compatibility. | WEB | P1 | L | — | 6A | NOT_STARTED |
| PRF-004 | Memory monitoring where available. | WEB, IOS | P2 | M | — | 7A | NOT_STARTED |
| PRF-005 | Background processing. | WEB, IOS, API | P0 | M | CLD-005 | 1B | IN_PROGRESS |
| PRF-006 | Task queues. | API | P0 | M | CLD-005 | 1B | COMPLETED |
| PRF-007 | Preview optimization. | WEB, IOS | P1 | M | — | 5A | NOT_STARTED |
| PRF-008 | Caching. | WEB, IOS | P1 | M | — | 7A | NOT_STARTED |
| PRF-009 | Progressive rendering. | WEB, IOS | P2 | L | — | 7A | NOT_STARTED |
| PRF-010 | Resource cleanup. | WEB, IOS | P1 | M | — | 7A | NOT_STARTED |
| PRF-011 | Large file handling. | WEB, IOS, API | P0 | L | MED-016 | 1B | IN_PROGRESS |
| PRF-012 | Processing cancellation. | WEB, IOS | P1 | M | CLD-005 | 7A | NOT_STARTED |
| PRF-013 | Metal-accelerated processing on iOS (added 2026-12-06). | IOS | P1 | L | — | 5A | NOT_STARTED |
| PRF-014 | Thermal and battery awareness for long tasks on iPhone (added 2026-12-06). | IOS | P2 | M | — | 7A | NOT_STARTED |

## 22. UIX — Interfaces, accessibility and localization

### Responsive Interface

Support:

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| UIX-001 | Desktop browsers. | WEB | P0 | M | FND-001 | 2A | NOT_STARTED |
| UIX-002 | Tablet browsers. | WEB | P1 | M | FND-001 | 2A | NOT_STARTED |
| UIX-003 | Mobile browsers. | WEB | P0 | M | FND-001 | 2A | IN_PROGRESS |
### Native and accessible interfaces (added 2026-12-06)

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| UIX-004 | Native iPhone interface in SwiftUI following iOS conventions. | IOS | P0 | L | — | 3 | NOT_STARTED |
| UIX-005 | iPad layout. | IOS | P3 | M | — | 3 | NOT_STARTED |
| UIX-006 | Dark and light appearance. | WEB, IOS | P1 | M | FND-001 | 2A | NOT_STARTED |
| UIX-007 | Screen reader support (VoiceOver on iOS, ARIA on the web). | WEB, IOS | P1 | M | — | 7A | NOT_STARTED |
| UIX-008 | Dynamic Type on iOS. | IOS | P1 | M | — | 3 | NOT_STARTED |
| UIX-009 | Full keyboard navigation on the web. | WEB | P1 | M | — | 7A | NOT_STARTED |
| UIX-010 | Reduced motion preference respected. | WEB, IOS | P1 | S | — | 2A | IN_PROGRESS |
| UIX-011 | Localization framework; initial languages to be decided. | WEB, IOS | P1 | M | — | 7A | NOT_STARTED |
| UIX-012 | Onboarding for new users. | WEB, IOS | P1 | S | — | 7A | NOT_STARTED |
| UIX-013 | Settings screen. | WEB, IOS | P1 | S | — | 2A | NOT_STARTED |
| UIX-014 | In-app help. | WEB, IOS | P2 | S | — | 7A | NOT_STARTED |
| UIX-015 | Haptic feedback on iPhone. | IOS | P3 | S | — | 3 | NOT_STARTED |

Desktop must provide the complete editing environment.

Mobile must provide an adapted interface with accessible editing and project management tools.

Do not simply scale down the desktop interface.

## 23. SEC — Security, privacy and trust

### Security, privacy and trust (added 2026-12-06)

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SEC-001 | HTTPS for every client, with HSTS at the reverse proxy. | API | P0 | S | — | 7A | NOT_STARTED |
| SEC-002 | Encryption of stored media and backups. | API | P0 | M | CLD-003 | 7A | NOT_STARTED |
| SEC-003 | Validation of uploaded files (type, size, content). | API | P0 | M | MED-016 | 1B | COMPLETED |
| MED-001 | Web media library /media-library: grid, pagination, upload queue (e2e/media-library.spec.ts, e2e/media-live.spec.ts). No folders, tags, search or sorting; iOS not done. |
| MED-007 | Status filter on the web library, applied to loaded pages only (e2e/media-library.spec.ts); the API has no filter parameter yet. iOS not done. |
| MED-009 | Image thumbnails made by the worker and shown through signed URLs (test_previews.py, e2e/media-live.spec.ts). No video, audio or HEIC thumbnails; iOS not done. |
| MED-010 | Metadata panel (type, size, dimensions, dates, checksum) on the web (e2e/media-library.spec.ts). iOS not done. |
| UIX-003 | Every web e2e test runs on a mobile Chromium profile (Pixel 7) with 44 px targets and no horizontal overflow. Not tested on Safari for iPhone (WebKit). |
| UIX-010 | Web animations follow the global prefers-reduced-motion rule (src/app/globals.css). iOS not done. |
| SEC-004 | Audit log of security-relevant events. | API | P1 | M | — | 7A | NOT_STARTED |
| SEC-005 | Moderation of generation prompts and outputs: filtering, reporting, blocking abusive users. | WEB, IOS, API | P1 | L | AIG-001 | 6B | NOT_STARTED |
| SEC-006 | Provenance metadata on AI-generated media. | API | P2 | M | AIG-001 | 6B | NOT_STARTED |
| SEC-007 | Privacy manifest and App Store privacy details for the iOS application. | IOS | P0 | S | — | 7B | NOT_STARTED |
| SEC-008 | Privacy policy and records of personal data processing. | WEB, IOS, API | P0 | S | — | 7A | NOT_STARTED |
| SEC-009 | License audit of dependencies, codecs and models. | API | P1 | M | MDL-002 | 7A | NOT_STARTED |
| SEC-010 | Security audit before public release. | API | P0 | L | — | 7A | NOT_STARTED |

## 24. BIL — Plans, billing and usage

Planned in ROADMAP.md stage 7C. The economic model is DEC-017 (PROPOSED).

### Plans, billing and usage (added 2026-12-06)

| ID | Feature | Platforms | Priority | Complexity | Dependencies | Phase | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BIL-001 | Free plan with usage limits. | WEB, IOS, API | P1 | M | ACC-002 | 7C | NOT_STARTED |
| BIL-002 | Subscription plans. | WEB, IOS, API | P1 | M | ACC-002 | 7C | NOT_STARTED |
| BIL-003 | In-app purchase with StoreKit on iOS for digital features. | IOS, API | P1 | L | BIL-002 | 7C | NOT_STARTED |
| BIL-004 | Web payments through a payment provider (to be chosen). | WEB, API | P1 | L | BIL-002 | 7C | NOT_STARTED |
| BIL-005 | Entitlements shared by the web and iOS for the same account. | API | P1 | M | BIL-002 | 7C | NOT_STARTED |
| BIL-006 | Quota enforcement per plan (storage, AI processing, rendering). | API | P1 | M | BIL-002, CLD-007 | 7C | NOT_STARTED |
| BIL-007 | AI credits for paid processing. | WEB, IOS, API | P2 | M | BIL-002, MDL-008 | 7C | NOT_STARTED |
| BIL-008 | Receipts and invoices. | WEB, IOS, API | P2 | S | ACC-002 | 7C | NOT_STARTED |
| BIL-009 | Administration view of usage and infrastructure costs. | WEB, API | P2 | M | ACC-002 | 7C | NOT_STARTED |

## 25. Global acceptance criteria

A feature is considered complete only when:

1. The interface is functional.
2. The corresponding processing engine exists.
3. The feature is connected to that engine.
4. Real input is processed.
5. Real output is produced.
6. Errors are handled.
7. The result can be verified.
8. Automated tests pass.

For a feature delivered on several platforms, these criteria apply on each platform, and the results of the same operation must be equivalent on the web, on iOS and on the backend.

Never replace real functionality with a visual placeholder.

Never silently remove existing functionality.

Document every completed module.

## 26. Evidence for COMPLETED and IN_PROGRESS features

| ID | Evidence |
| --- | --- |
| FND-001 | src/components/layout/app-shell.tsx; e2e test "module pages are reachable from the navigation" (desktop and mobile projects); mobile drawer checked in the 2026-12-06 manual browser check (PROJECT_STATUS.md). |
| FND-002 | src/app/[module]/page.tsx and src/config/modules.ts; every module shows NOT_STARTED; production page check 2026-12-06. |
| FND-003 | src/proxy.ts; e2e test "unknown page returns 404 on the first request"; verify:phase1. |
| FND-004 | src/services/api; e2e/backend-connection.spec.ts (live /health, new request, error state, HTTP 502); verify:phase1 F3, F4 (timeout) and I1–I5. |
| FND-005 | backend/app/api/routes; backend/tests/test_health.py and test_health_cache.py. |
| FND-006 | backend/tests/test_health_cache.py and test_integration.py (200 concurrent requests against real PostgreSQL). |
| FND-007 | src/config/security-headers.ts, backend/app/core/security.py; tests/unit/security-headers.test.mjs, e2e/security-headers.spec.ts, backend/tests/test_security_headers.py. |
| FND-008 | backend/app/main.py; backend/tests/test_cors.py. |
| FND-009 | src/config/api-url.ts; tests/unit/api-url.test.mjs; verify:phase1 F0 and F1; CI frontend job. |
| FND-010 | backend/app/core/errors.py; backend/tests/test_errors.py. |
| FND-011 | docker-compose.yml, backend/Dockerfile; CI integration job (standard Docker build). |
| FND-012 | backend/requirements*.lock; backend/tests/test_lock_files.py; CI dependency-audit job. Dependabot becomes active only after the merge into main. |
| FND-013 | .github/workflows/ci.yml; all five jobs successful on PR #1 (for example run 47686034332, head 12ac034). |
| FND-014 | src/app/globals.css and src/components/ui; the light theme is defined but not exposed (IN_PROGRESS). |
| ACC-001 | backend/app/api/routes/accounts.py; backend/tests/test_accounts_api.py; web page /account/sign-up (e2e/accounts.spec.ts, e2e/accounts-live.spec.ts against the real API). iOS not started. |
| ACC-002 | backend/app/api/routes/auth.py (sessions); backend/tests/test_auth_api.py; web pages /account/sign-in and sign-out (e2e/accounts-live.spec.ts). iOS not started. |
| ACC-003 | backend/app/core/auth.py (opaque tokens stored hashed, single-use refresh rotation, revocation); backend/tests/test_auth_core.py, test_auth_api.py; web session manager src/services/auth (tests/unit). iOS not started. |
| ACC-005 | Verification tokens and endpoints (backend/tests/test_accounts_api.py, flow through the email outbox); web page /account/verify-email. No real email is sent (provider: owner decision). iOS not started. |
| ACC-006 | Password reset endpoints (backend/tests/test_auth_api.py); web page /account/reset-password. No real email is sent (provider: owner decision). iOS not started. |
| ACC-010 | POST /api/v1/accounts/me/deletion with cascade deletion of sessions, projects and media (backend/tests/test_accounts_api.py, test_integration_media_projects.py); web account page. iOS not started. |
| ACC-014 | Per-IP rate limits and per-address lockout counting failures only (backend/app/services/auth.py, app/core/rate_limit.py); backend/tests/test_auth_api.py, test_rate_limit.py (including real Redis in CI). |
| ACC-015 | Every account, project, media and job query is filtered by owner; another user's resource answers 404 (tests in test_projects_api.py, test_media_api.py, test_jobs.py). Sharing is not implemented. |
| PRJ-001 | POST /api/v1/projects (backend/tests/test_projects_api.py). Web and iOS screens not done yet. |
| PRJ-002 | PATCH /api/v1/projects/{id} with If-Match (test_projects_api.py). Web screen /project-management (e2e/projects.spec.ts on desktop and mobile, e2e/projects-live.spec.ts against the real API). iOS not done. |
| PRJ-003 | POST /api/v1/projects/{id}/duplicate (test_projects_api.py). Web screen /project-management (e2e/projects.spec.ts on desktop and mobile, e2e/projects-live.spec.ts against the real API). iOS not done. |
| PRJ-004 | Trash and permanent deletion endpoints (test_projects_api.py). Web screen /project-management (e2e/projects.spec.ts on desktop and mobile, e2e/projects-live.spec.ts against the real API). iOS not done. |
| PRJ-006 | Project version counter and named versions API (test_projects_versions.py). Web screen /project-management (e2e/projects.spec.ts on desktop and mobile, e2e/projects-live.spec.ts against the real API). iOS not done. |
| PRJ-007 | Multi-step undo and redo as history.revert operations (test_operations_undo_redo.py). Web screen /project-management (e2e/projects.spec.ts on desktop and mobile, e2e/projects-live.spec.ts against the real API). iOS not done. |
| PRJ-009 | media.project_id references projects (test_integration_media_projects.py). Web screen /project-management (e2e/projects.spec.ts on desktop and mobile, e2e/projects-live.spec.ts against the real API). iOS not done. |
| PRJ-013 | Append-only operation log with server sequences, optimistic concurrency and idempotency (test_operations_api.py, test_operations_concurrency.py). No studio defines operation types yet; clients not done. Wave D: first Photo operation types validated by the server (photo.source, photo.adjust, photo.crop, photo.rotate, photo.flip) and GET /api/v1/projects/{id}/photo-state replaying the log (test_projects_photo.py). No Photo editor yet. |
| PRJ-014 | GET /api/v1/projects/{id}/operations with time and author device (test_operations_api.py). Web screen /project-management (e2e/projects.spec.ts on desktop and mobile, e2e/projects-live.spec.ts against the real API). iOS not done. |
| PRJ-015 | Version restore as a history.revert operation (test_projects_versions.py, test_operations_undo_redo.py). Web screen /project-management (e2e/projects.spec.ts on desktop and mobile, e2e/projects-live.spec.ts against the real API). iOS not done. |
| PRJ-016 | Named versions API (test_projects_versions.py). Web screen /project-management (e2e/projects.spec.ts on desktop and mobile, e2e/projects-live.spec.ts against the real API). iOS not done. |
| PRJ-017 | Trash with restore (test_projects_api.py). Web screen /project-management (e2e/projects.spec.ts on desktop and mobile, e2e/projects-live.spec.ts against the real API). iOS not done. Wave D: automatic purge after 30 days run by the worker maintenance (test_projects_purge.py). |
| MED-016 | Chunked, resumable upload with signed URLs (backend/tests/test_media_upload.py, including an interrupted request). Local filesystem storage only (S3-compatible storage: owner decision). Web: resumable upload engine on /media-library (tests/unit/media-upload.test.mjs, e2e/media-live.spec.ts). iOS not done. Wave D: resume after a page reload on the web (same file checked by name, size and SHA-256; e2e/media-resume-live.spec.ts against the real API) and GET /api/v1/media?status=pending_upload (test_media_resume.py). |
| MED-017 | SHA-256 verified on completion (test_media_upload.py); computed by the web client, incrementally above 256 MiB (tests/unit/media-sha256.test.mjs). iOS not done. |
| MED-025 | DELETE /api/v1/media/{id} removes the record, the file and the thumbnail (test_media_api.py). Web screen /project-management (e2e/projects.spec.ts on desktop and mobile, e2e/projects-live.spec.ts against the real API). iOS not done. |
| CLD-001 | Accounts, projects, media and jobs endpoints under /api/v1, exported to contracts/openapi.json with the ErrorResponse schema; drift test backend/tests/test_openapi_contract.py and npm run api:types:check in CI. |
| CLD-002 | TypeScript types generated from the contract and used by the web client (src/types/accounts.ts aliases src/types/api.generated.ts; npm run api:types:check). Wave D: Swift client generated from the contract with swift-openapi-generator (Apache-2.0), built and tested on Linux (ios/CreativeAIStudioAPI, 36 tests; CI job swift-client). The iOS app itself is not built (needs macOS). |
| CLD-004 | HMAC-signed, expiring upload, download and thumbnail URLs bound to method, media and resource (test_media_upload.py, test_media_download.py). Local storage only. |
| CLD-005 | Database-backed job queue with progress, cancellation, retries with backoff, worker leases and SKIP LOCKED claims (backend/app/services/jobs.py; tests test_jobs.py, test_workers.py on SQLite and PostgreSQL). |
| CLD-006 | Image thumbnails with Pillow in the worker (test_previews.py). No video or audio previews (FFmpeg: owner decision). |
| CLD-008 | Fixed-window rate limits (Redis, memory fallback) on every /api/v1 endpoint: per IP on public and signed-URL endpoints, per signed-in user on accounts, projects, media and jobs (rate_limit(per="user")); request bodies above 1 MiB answer 413 before being read (app/core/body_limit.py). Tests: test_rate_limit.py, test_security_rate_limits.py (automatic discovery), test_projects_rate_limits.py, test_media_rate_limits.py, test_body_limit.py, test_security_body_limit.py. |
| CLD-009 | Alembic migrations 0001 and 0002; tests/test_migrations.py checks that they produce exactly the models' schema and can be undone; CI applies them to PostgreSQL (alembic upgrade head and alembic check). |
| PRF-005 | Background worker service (python -m app.workers.jobs, Docker Compose service worker). Only thumbnail jobs exist; clients do not show job progress yet. |
| PRF-006 | Same evidence as CLD-005 (job queue). |
| PRF-011 | Streaming chunked upload and ranged download (test_media_upload.py, test_media_download.py). Wave D: a 3 GiB upload with five connection cuts and resumes, ranged and resumed download, server memory bounded at about 100 MiB (backend/tests/test_load_large_uploads.py, RUN_LARGE_TESTS=1); 300 MB browser upload cut offline and resumed (e2e/large-upload-network-cut.spec.ts). |
| SEC-003 | Allowlist of media types, maximum size, checksum and magic-byte content check (backend/app/services/media.py; tests test_media_api.py, test_media_upload.py). |
| DSH-005 | Project cover thumbnail from its latest ready image on the web dashboard, loaded lazily (e2e/dashboard.spec.ts). iOS not done. |
| DSH-004 | Recent projects on the web dashboard (e2e/dashboard.spec.ts, e2e/media-resume-live.spec.ts). iOS not done. |
END OF SPECIFICATION.
