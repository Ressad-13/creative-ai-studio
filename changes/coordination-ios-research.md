# coordination: ios-research

Branch: claude/coordination-ios-research
Features: CLD-002 (Swift client), UIX-004 (native iPhone interface, structure only), ACC-004 (Keychain, unverified), CLD-003 / CLD-006 (research only)
Status proposed for each feature:
- CLD-002 IN_PROGRESS (Swift part done and tested on Linux; TypeScript part already exists): ios/CreativeAIStudioAPI tests SampleDecodingTests (13 tests on 25 real backend responses), AuthenticationMiddlewareTests (9), ContractSyncTests (2), ErrorMappingTests (5), UploadPlanTests + ResumableUploaderTests (6): 36 tests pass with `swift test`.
- UIX-004 IN_PROGRESS (structure; SwiftUI never compiled, needs macOS): ios/CreativeAIStudio core tested on Linux: SessionModelTests (7), ProjectsModelTests (4), SettingsModelTests (2), MediaLibraryModelTests (3), UserMessageTests (1): 17 tests pass.
- ACC-004 stays NOT_STARTED as a feature: KeychainTokenStore written, unverified (Security framework, macOS only).
- CLD-003, CLD-006: no change of status; research notes for owner decisions D1 and D3.

## Changes
- ios/CreativeAIStudioAPI (Swift package, tools 6.0): swift-openapi-generator 1.14.4 build plugin (Apache-2.0) generates types and client at build time from Sources/CreativeAIStudioAPI/openapi.json, a file DERIVED from contracts/openapi.json by Scripts/derive_openapi.py (single source of truth; the derived file stores the source SHA-256 and a test fails when it is stale). Reason: the generator drops every `anyOf: [X, null]` property (next_cursor, deleted_at, project_id, width, upload, details, cursor and If-Match parameters...), so a plain symlink produced a client that could not paginate.
- Hand-written CreativeAIStudioClient: APIConfiguration/APIClientFactory (URLSession transport via swift-openapi-urlsession 1.4.0), RFC3339DateTranscoder (dates with and without fractional seconds, both sent by the backend), TokenStore + InMemoryTokenStore, TokenRefresher (one refresh shared by concurrent 401s, never spends a refresh token twice), AuthenticationMiddleware (bearer on protected operations, one retry with replayed body, session expiry callback), APIError/APIErrorCode (ErrorResponse codes, details, received_bytes, current_version, undocumented responses), StudioService facade (accounts, projects with If-Match, media upload/status/complete, jobs), UploadPlan/SignedUploadURL/ResumableUploader, SHA256Hasher (CryptoKit on Apple, portable elsewhere).
- Scripts/capture_samples.py: runs the real FastAPI app (temporary SQLite, temporary media directory) through its test client and writes the response samples used by the Swift tests.
- ios/CreativeAIStudio (Swift package): CreativeAIStudioCore (Observation view models: SessionModel, Sign-in/Sign-up forms, ProjectsListModel, ProjectDetailModel, MediaLibraryModel with a persisted UploadQueue for resume after relaunch, FileMediaSource, SettingsModel/AppSettings, UserMessage, AppEnvironment, KeychainTokenStore under `#if canImport(Security)`); CreativeAIStudioUI (SwiftUI views by feature: Accounts, Projects, Media with PhotosPicker and polling instead of push, Settings, all under `#if canImport(SwiftUI)`); App/CreativeAIStudioApp.swift (@main for the Xcode target); project.yml (XcodeGen, unverified).
- ios/README.md: layout, single-source strategy, Linux build, opening on a Mac for free (Personal Team), verified versus unverified.
- docs/research/: s3-self-hosted.md (D1), ffmpeg-licensing.md (D3), heic-licensing.md (D3), native-api-contracts.md (requests for the API).

## Interfaces
- Endpoints added or changed: none (contracts/openapi.json untouched).
- Events, environment variables, migrations: none. New Swift package dependencies (Package.resolved committed in ios/): swift-openapi-generator 1.14.4, swift-openapi-runtime 1.13.4, swift-openapi-urlsession 1.4.0, swift-http-types 1.8.0 (Apple, Apache-2.0); generator build-time only: OpenAPIKit 6.4.0 (MIT), Yams 6.3.0 (MIT), swift-argument-parser 1.8.2, swift-algorithms 1.2.1, swift-collections (Apache-2.0). No Python or npm dependency.

## Tests run (commands and results)
- Toolchain: Swift 6.4.3 (swift-6.4.3-RELEASE, x86_64-unknown-linux-gnu) from the official Docker Hub image swift:6.4.3-noble (layers verified by sha256 digest, extracted to /home/user/.swift/rootfs, used through chroot). download.swift.org was blocked by the network policy.
- cd ios/CreativeAIStudioAPI && swift build: "Build complete!", 0 warnings; swift test: "Test run with 36 tests in 6 suites passed".
- cd ios/CreativeAIStudio && swift build: "Build complete!", 0 warnings; swift test: "Test run with 17 tests in 5 suites passed".
- python3 -I ios/CreativeAIStudioAPI/Scripts/derive_openapi.py --check: up to date.
- env -u DATABASE_URL backend/.venv/bin/python ios/CreativeAIStudioAPI/Scripts/capture_samples.py: 25 samples written.
- backend/.venv/bin/ruff check and ruff format --check on ios/CreativeAIStudioAPI/Scripts: passed.
- python3 scripts/check_scope.py --base 53b88a0: see the final report.

## Limits and manual validation needed
- Not compiled anywhere: CreativeAIStudioUI (SwiftUI, PhotosUI), App entry, KeychainTokenStore, CryptoKit branch, project.yml. Manual: on the owner's Mac, `xcodegen generate` (or the manual steps in ios/README.md), build, run on the simulator and on an iPhone with a Personal Team, sign in against a local backend, upload a photo with the app sent to background.
- No background URLSession uploader yet (the foreground ResumableUploader is used); no localization catalog (English only); no thumbnail display in the grid (needs signed thumbnail URLs per cell).
- Research: most project and patent-pool websites were blocked (ffmpeg.org, min.io, garagehq.deuxfleurs.fr, seaweedfs.com, docs.ceph.com, zenko.io, via-la.com, accessadvance.com, aomedia.org, gnu.org, pyav.org); licenses were read from the official git repositories instead and patent-pool facts only from search results (marked "secondary" and "unclear"). Not legal advice.

## Requests to the coordinator
- Exporter: emit nullable values as OpenAPI 3.1 `type: [X, "null"]` instead of `anyOf: [X, {"type": "null"}]` (app/core/openapi.py), so that contracts/openapi.json is usable by swift-openapi-generator as is (docs/research/native-api-contracts.md item 1).
- Stable short operation IDs (`generate_unique_id_function` or explicit operation_id) before any client release (item 2); the Swift public-operation list is tied to them.
- Document "RFC 3339 UTC, fractional seconds optional" and publish error codes per operation (items 3, 4).
- Backend proposals: device_name on sessions + sessions list/revoke (ACC-012), refresh-token grace period, ETag/If-None-Match and updated_after for polling, optional client ids for offline creation, longer-lived or refreshable upload targets, idempotent complete, client-supplied thumbnails, thumbnail_url in lists (items 5-12).
- Optional CI: a Linux job running `swift build && swift test` in ios/CreativeAIStudioAPI and ios/CreativeAIStudio with the free swift:6.4.3-noble image, and `derive_openapi.py --check` next to the TypeScript drift check.
- Decisions D1/D3: see the recommendations at the end of each research note (SeaweedFS then Garage later for S3; client-side previews now; LGPL decode-only FFmpeg on the server later; no GPL pillow-heif or PyAV wheels in anything distributed).
- Allow-list for future research sessions if wanted: ffmpeg.org, via-la.com, accessadvance.com, download.swift.org.
