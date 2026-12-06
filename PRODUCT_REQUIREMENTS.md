# Creative AI Studio — Product Requirements

Last updated: 2026-12-06. Status of this document: specification.

Only the technical foundation exists today (roadmap stage 1A; PROJECT_STATUS.md). Every product capability described here is planned unless FEATURES.md marks it COMPLETED with evidence.

## 1. Purpose of this document

This document defines what Creative AI Studio must be:
* its vision;
* its users;
* its scope and releases;
* its functional and non-functional requirements;
* its AI strategy;
* its economic model, costs, licenses and risks.

It is the entry point of the specification:

| Document | Role |
| --- | --- |
| PRODUCT_REQUIREMENTS.md | Why and for whom; scope, releases, requirements, economics, risks |
| FEATURES.md | The complete feature catalog, with ID, platforms, priority, complexity, dependencies, phase and real status (DEC-015) |
| COMPETITIVE_BENCHMARK.md | Competitors, from dated official sources |
| ARCHITECTURE.md | Target architecture: native iOS application, web application, shared backend, API, synchronization, multi-model AI |
| ROADMAP.md | Phases, stages and releases |
| TECHNICAL_DECISIONS.md | Formal decisions (DEC-001 to DEC-018) |
| AI_MODELS.md | Model registry, execution environments, license inventory, AI costs |
| PROJECT_STATUS.md | Real state of the code |

Feature catalog: 503 features (P0 109, P1 201, P2 148, P3 45).

## 2. Vision

Creative AI Studio is an all-in-one professional creative platform for photo, video and audio work, with AI generation and AI assistance. It consists of two complementary applications sharing one backend (DEC-014):

* **a native iOS application** in Swift and SwiftUI, designed first for iPhone. It captures, imports, edits and publishes on the go, and uses the iPhone's camera, photo library, media frameworks and on-device AI;
* **a complete web application** in Next.js, React and TypeScript, which provides the complete studios on large screens;
* **a shared backend** in Python and FastAPI, which holds the accounts, projects, media, history and versions, runs heavy processing and AI tasks, and synchronizes both applications.

A user starts a project on iPhone, continues it in the web application, and finds the same media, history and versions on both.

Product principles:
* real processing only;
* non-destructive editing;
* the user's media stay private by default;
* costs and limits are shown before paid processing;
* every feature reports its real status.

## 3. Target users

These personas are working assumptions. No user research has been done yet; validating them is an open point (section 15).

| Persona | Needs | Main platform |
| --- | --- | --- |
| Mobile creator (social media) | Shoot, edit and publish quickly from the iPhone; captions, vertical formats, AI effects | iOS |
| Freelance photographer | Import from the iPhone and from cameras; professional photo adjustments, retouching, restoration; delivery | Web, iOS |
| Freelance videographer or editor | Multi-track editing, color, audio cleanup, subtitles, exports | Web |
| Small studio or marketing team | Shared projects, review, brand consistency, automations and batch work | Web, iOS |

## 4. Goals and success measures

| Goal | Measure | Target |
| --- | --- | --- |
| Reliable work across devices | Data loss in synchronization tests and in production incidents | Zero data loss: a requirement, not a statistic |
| Real results | Share of features marked COMPLETED with evidence of real processing | 100 % of COMPLETED features (DEC-015) |
| Useful MVP | Activation and retention of first users | To be defined before R1 (no data today) |
| Controlled costs | Infrastructure and AI cost per active user | To be measured in stage 6A; targets set with DEC-017 |
| Quality on both platforms | Crash-free sessions on iOS; end-to-end test pass rate on web and iOS | Targets to be defined before R1 |

No numeric target is invented in this document. Targets are set once measurements exist.

## 5. Scope

**In scope:**
* the native iOS application (iPhone first);
* the web application (desktop, tablet and mobile browsers);
* the shared backend;
* synchronization;
* the photo, video, audio and color studios;
* AI image and video generation;
* the AI Creative Director and agents;
* automations;
* collaboration;
* professional tools;
* plans and billing.

**Not in scope** (these items need a new owner decision to enter scope):
* an Android application;
* native desktop applications (macOS, Windows);
* converting the Next.js application into an iOS application or wrapping it in a web view;
* training foundation AI models;
* a marketplace of third-party plugins;
* real-time simultaneous co-editing in the first releases (P3, COL-010).

iPad: the iPhone comes first. iPad support is DEC-014 open point 2 (UIX-005, P3).

## 6. Releases

Releases are defined by priority (FEATURES.md). Their stages and exit criteria are in ROADMAP.md (section "Feature catalog, releases and realism").

| Release | Content | Count |
| --- | --- | --- |
| R0 — Foundation | Stage 1A (completed) | 14 features in domain FND: 13 COMPLETED, 1 IN_PROGRESS |
| R1 — MVP | All P0 features (the 14 FND features of R0 are P0 and already delivered or in progress; 95 P0 features remain) | 109 |
| R2 — Professional product | All P1 features | 201 |
| R3 — Advanced | All P2 features | 148 |
| Later | P3 features | 45 |

R1 contents (P0), by domain:

| Domain | What R1 delivers | Main IDs |
| --- | --- | --- |
| Accounts | Sign-up, sign-in, sessions, Keychain storage on iOS, verification, password reset, account deletion, authorization | ACC-001 to ACC-006, ACC-010, ACC-014, ACC-015 |
| Dashboard | Create, open, rename and delete projects; import media; recent projects with thumbnails | DSH (P0 rows) |
| Projects | Create, rename, delete, autosave, versions, history, restore, undo and redo, recovery, media linking | PRJ-001, PRJ-002, PRJ-004 to PRJ-009, PRJ-013 to PRJ-015 |
| Media | Library, thumbnails, resumable uploads, iPhone photo library import, background transfers, HEIC and HEVC | MED-001, MED-009, MED-016 to MED-018, MED-022, MED-023, MED-025 |
| Synchronization | Same projects and media on both applications; change log; conflicts without data loss; offline queue on iOS; status indicator | SYN-001 to SYN-004, SYN-006 to SYN-010, SYN-015 |
| Photo | Import and export of JPEG, PNG and HEIC; essential adjustments; white balance; before and after comparison | PHO section 3.1 to 3.3 (P0 rows) |
| Export | Image export controls; progress and errors; save to the iPhone photo library | EXP (P0 rows) |
| Cloud and security | API contract, object storage, signed URLs, jobs, previews, rate limiting, migrations, backups, monitoring, HTTPS, encryption, upload validation, privacy, App Store privacy, security audit | CLD, SEC and PRF (P0 rows) |
| Interfaces | Responsive web for desktop and mobile browsers; native iPhone interface | UIX-001, UIX-003, UIX-004 |

R1 is photo-first. Video editing, audio, generation and AI arrive in R2, so that R1 can ship after the critical path 1B → 2 and 3 → 4A → 5A (P0) → 7A and 7B.

## 7. Functional requirements

The detailed requirements are the rows of FEATURES.md. This section lists the domain-level requirements and links them to the catalog.

1. **Accounts and access (ACC).**
   * One account for the web and iOS.
   * Secure sessions for browsers and for native clients.
   * Account deletion inside each application.
   * Every resource belongs to a user or is explicitly shared.
2. **Projects, history and versions (PRJ).**
   * Every edit is a platform-neutral, non-destructive operation (PRJ-013), so a project opens identically everywhere.
   * Projects keep a history (who, when, which device), versions and restore points.
   * They survive refreshes, crashes and the termination of the iOS application.
3. **Media (MED, CLD).**
   * Large files go directly to object storage with resumable, checksum-verified transfers.
   * Originals are immutable.
   * iPhone formats (HEIC, HEVC) are supported.
   * iOS imports from the camera, the photo library, the Files app and other apps.
4. **Synchronization (SYN).**
   * The backend is the source of truth.
   * Changes carry their base version.
   * Conflicts are detected and never resolved by silently discarding work.
   * iOS works offline and replays its queue in order after reconnection.
   * Open clients and iOS in the background are notified of changes.
5. **Studios (PHO, VID, AUD, CLR, PRO, EXP).**
   * The web application provides complete professional studios.
   * The iOS application provides an iPhone subset per studio, decided before each studio stage (DEC-014, open point 9).
   * The same operation gives equivalent results on the web, on iOS and on the backend.
   * Exports are verified before being reported as complete.
6. **AI generation (AIG, AIV).**
   * Image and video generation with real models or providers.
   * Model limitations and costs are shown before execution.
   * Generation history is kept.
7. **AI Creative Director and agents (AGT).**
   * Natural-language instructions become validated plans of real tool calls, with confirmation of destructive or paid steps, monitoring, verification of results and a history.
   * Specialized agents use the same tool layer.
8. **Automations (AUT).**
   * Presets, batch processing, recipes and automatic actions on import.
   * Shortcuts and App Intents on iOS.
   * Automations run the same real operations as manual edits.
9. **Collaboration (COL).**
   * Share links, roles, comments (including time-coded comments), activity and notifications.
   * Real-time co-editing is P3.
10. **Plans and billing (BIL).**
    * Free plan, subscriptions, credits for costly processing.
    * Entitlements shared between the web and iOS.
    * StoreKit purchases on iOS.

## 8. Non-functional requirements

| Area | Requirement |
| --- | --- |
| Reliability | No data loss in synchronization. Every operation is idempotent. Media transfers are resumable and verified. |
| Performance | Previews stay interactive during editing (rendering is progressive, and heavy work runs in the background). Long tasks report progress and can be cancelled. Numeric budgets are set per studio before its stage (ARCHITECTURE.md, section 11). |
| Platform equivalence | The same operation gives the same result on the web, on iOS and on the backend, within a tolerance defined and tested per operation. |
| Security | HTTPS everywhere; authorization on every request; secrets only on the backend; Keychain on iOS; upload validation; rate limiting; audit log; security audit before release (SEC). |
| Privacy | The user's media stay private by default. External AI processing requires consent. Personal data can be exported and deleted. Privacy manifest and App Store privacy details are provided. |
| Accessibility | The web targets WCAG 2.2 level AA. iOS supports VoiceOver and Dynamic Type. Reduced motion is respected everywhere (UIX). |
| Compatibility | Current desktop and mobile browsers. The minimum iOS version is DEC-014 open point 2. Older published iOS versions keep working through API versioning. |
| Offline | iOS: edit offline and synchronize later. Web: online-first; read-only offline access is P3. |
| Localization | Localization framework from the start. Initial languages: open point (section 15). |
| Observability | Logs, metrics, alerts and crash reports for the backend, the web and iOS before R1 (stage 7A, 7B). |

## 9. AI requirements

* **Multiple models, local and cloud (DEC-016).**
  * Each task uses the model selected for it.
  * Tasks run on the iPhone (Core ML), in the browser (ONNX Runtime Web, Transformers.js, WebGPU), on backend GPU workers, or with external providers behind server-side adapters.
  * Local execution is preferred when its quality is sufficient (ARCHITECTURE.md, section 2.8; AI_MODELS.md, section 15).
* **No fake AI.** A task reports its real status. A model is marked operational only after it has run and been tested.
* **Licensing (DEC-018).** Only models whose license allows commercial use on the platform where they run. Non-commercial models stay out of production. The license inventory is in AI_MODELS.md, section 16.
* **Costs and consent.** Paid processing is estimated and confirmed before it starts. Media leave our infrastructure only with consent.
* **Safety.** Moderation of prompts and outputs, reporting and blocking (required for AI content creation apps on the App Store, Guideline 1.2). Provenance metadata on generated media. Identity Lock for protected areas.

## 10. Economic strategy

Decision status: DEC-017, PROPOSED. Prices are not decided.

* **Model.**
  * A freemium offer: a real free plan.
  * Subscriptions for professional features and storage.
  * Credits or quotas for costly cloud processing.
  * One account and the same entitlements on the web and on iOS.
* **Market references** (COMPETITIVE_BENCHMARK.md, consulted 2026-12-06; to re-check before pricing):
  * Individual creative subscriptions are listed between about 10 and 35 USD per month. Examples: Picsart Pro 10.50 USD per month billed yearly, Runway Standard 12 USD, Apple Creator Studio 12.99 USD, Lightroom 11.99 USD, Canva Pro 12 USD billed yearly, Descript Hobbyist 16 or 24 USD, CapCut Pro 19.99 USD, Photoshop 22.99 USD.
  * Credit allowances are common for AI generation.
  * Strong free offers exist (Premiere on iPhone, Affinity, DaVinci Resolve free edition).
* **Cost levers.**
  * On-device and browser processing has no cost per task for us.
  * Proxies and previews reduce storage transfer.
  * Model choice per quality level, batching and quotas limit GPU and provider costs.
* **Distribution constraints.**
  * Digital features in the iOS application are sold through in-app purchase (App Review Guideline 3.1.1, read in a partial version of the guidelines).
  * Apple's commission is 15 % under the App Store Small Business Program for developers with proceeds up to 1 million USD (Apple page, read on 2026-12-06). The standard rate was not verified for this document.
  * Web payments go through a payment provider to be chosen; its fees were not verified.
* **Decision inputs still needed:**
  * measured cost per task (AI_MODELS.md, section 17);
  * storage and egress per active user;
  * a target margin;
  * the free plan's limits.

## 11. Costs

Only figures read on official pages are given; everything else is a cost driver to measure.

| Cost item | Type | Known figure (source, date) | To do |
| --- | --- | --- | --- |
| Apple Developer Program | Fixed, yearly | 99 USD per year (developer.apple.com/programs, 2026-12-06) | Membership before phase 3 distribution |
| macOS CI runners | Variable | Standard GitHub-hosted runners free on public repositories; macOS 0.062 USD per minute otherwise (GitHub Docs, via search, 2026-12-06) | Decide the repository visibility and estimate the iOS build minutes |
| Mac with Xcode for iOS development | Fixed | Not estimated | Required for phase 3 |
| Backend hosting (API, PostgreSQL, Redis) | Fixed and variable | Not estimated: provider not chosen | Choose a provider in stage 7A |
| Object storage and egress | Variable, grows with media volume | Not estimated: provider not chosen (DEC-014, open point 8) | Measure GB per active user |
| GPU inference | Variable, the largest AI cost | Not estimated | Measure in stage 6A |
| External AI providers | Variable, per call | Published per provider; not collected | Collect when providers are shortlisted |
| App Store commission | Variable, share of iOS revenue | 15 % under the Small Business Program (Apple, 2026-12-06) | Confirm the standard rate |
| Payment provider fees (web) | Variable | Not verified | Choose the provider in stage 7C |

## 12. Licenses and dependencies

* **Current dependencies.** The foundation's dependencies are pinned (package-lock.json; hash-locked Python lock files, DEC-013) and audited in CI (npm audit, pip-audit).
* **Planned dependencies.** Every planned dependency follows the dependency policy (TECHNICAL_DECISIONS.md, section 7) and DEC-018.
* **Codecs.**
  * FFmpeg stays in an LGPL configuration unless a GPL build is explicitly approved for backend-only use.
  * Codec patents and the iOS and browser codec support are to be reviewed per format (HEVC, ProRes) before the video stages.
* **AI models.** The license inventory with sources and dates is in AI_MODELS.md, section 16. Today:
  * verified directly: 3 code licenses;
  * verified through official domains: 6 entries;
  * LICENSE_UNKNOWN: SAM 2, RMBG-2.0, LTX-Video and the other candidates.
* **Apple platform rules** to apply in phase 3 and stage 7B:
  * account deletion in the app;
  * an equivalent privacy-preserving login option if third-party login is offered (Guideline 4.8);
  * privacy manifest;
  * user-generated content rules for AI creation apps (Guideline 1.2);
  * disclosure of data shared with third-party AI (Guideline 5.1.2(i)).

## 13. Risks

| ID | Risk | Probability | Impact | Mitigation |
| --- | --- | --- | --- | --- |
| R-01 | The scope is very large (503 features) for a team whose size is not defined | High | High | Releases by priority; photo-first MVP; no dates before the team is defined (ROADMAP.md) |
| R-02 | Two client codebases (Swift and TypeScript) double the interface work | High | High | Shared API contract and operation model; generated clients (CLD-002); iPhone subset per studio |
| R-03 | Different render results on web, iOS and backend | High | High | Platform-neutral operation model (PRJ-013); reference renders; equivalence tests; authoritative backend renders for exports |
| R-04 | Synchronization bugs cause data loss | Medium | Critical | Operation log with optimistic concurrency; no silent conflict resolution; automated cross-client tests (phase 4 criteria) |
| R-05 | GPU and provider costs exceed revenue | Medium | High | Local execution first; cost estimates and confirmation; credits and quotas; metering from the first AI feature (DEC-016, DEC-017) |
| R-06 | A model's license forbids the intended use | Medium | High | License inventory, per-platform check, LICENSE_UNKNOWN blocks activation (DEC-018) |
| R-07 | App Store rejection (AI content moderation, in-app purchase, privacy) | Medium | High | Requirements in SEC and BIL; review of the App Review Guidelines before stage 7B |
| R-08 | Strong competitors with free tiers | High | Medium | Useful free plan; differentiation by privacy, multi-model transparency, honest costs and Identity Lock, to be validated with users |
| R-09 | iOS development cannot be done in the current Linux environment | Certain | Medium | Mac with Xcode, Apple Developer Program and macOS CI runners before phase 3 |
| R-10 | External provider changes (prices, terms, shutdown) | Medium | Medium | Adapters and fallback models; no single-provider dependency (DEC-016) |
| R-11 | Regulatory obligations for AI-generated content and personal data | Medium | High | Provenance metadata, consent, data export and deletion. The precise legal obligations per market have not been analyzed (section 15) |
| R-12 | Benchmark figures become outdated | High | Low | Re-check the sources before pricing and external use (COMPETITIVE_BENCHMARK.md, section 7) |

## 14. Acceptance

A feature is accepted only under the global acceptance criteria of FEATURES.md (section 25), on each platform where it is delivered. A release is accepted when all its features are COMPLETED with evidence and its ROADMAP.md exit criteria pass.

## 15. Open questions

1. Validation of the personas and of the photo-first MVP with real users.
2. Team size and skills, which determine any calendar.
3. Initial interface languages.
4. Plans, prices, free plan limits and credit values (DEC-017).
5. Hosting, object storage and payment providers.
6. Legal review: personal data, AI-generated content obligations per market, codec patents.
7. The ten open points of DEC-014, including repository layout, minimum iOS version, authentication, iOS persistence, sync model, real-time channel, storage formats and the iOS scope per studio.
