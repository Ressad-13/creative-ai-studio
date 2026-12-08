# Creative AI Studio — native iOS application (preparation)

Status (2026-12-07): structure and API client prepared on Linux, application not yet
built (that needs macOS). DEC-014, API_CONTRACTS.md section 9.

```
ios/
  CreativeAIStudioAPI/        Swift package: API client (builds and tests on Linux)
    Package.swift
    Sources/CreativeAIStudioAPI/      generated at build time from openapi.json
      openapi.json                    DERIVED from contracts/openapi.json (do not edit)
      openapi-generator-config.yaml
    Sources/CreativeAIStudioClient/   hand-written layer
    Scripts/derive_openapi.py         contracts/openapi.json -> openapi.json above
    Scripts/capture_samples.py        real backend responses -> test samples
    Tests/CreativeAIStudioClientTests/
  CreativeAIStudio/           Swift package: the application
    Package.swift
    Sources/CreativeAIStudioCore/     view models, forms, uploads, Keychain, photo studio core
                                      (Linux-tested, except the Keychain store and the
                                      CoreImage renderer)
    Sources/CreativeAIStudioUI/       SwiftUI views (compiled only on Apple platforms)
    App/CreativeAIStudioApp.swift     @main entry for the Xcode app target
    project.yml                       XcodeGen specification of the app target
    Tests/CreativeAIStudioCoreTests/
```

## Single source of truth for the contract

contracts/openapi.json (exported from the FastAPI code) is the only source.
swift-openapi-generator (Apple, Apache-2.0) runs as a **build plugin** on
`Sources/CreativeAIStudioAPI/openapi.json`; nothing generated is committed. That file is
not a copy to edit but a **derived** file: swift-openapi-generator 1.14 drops every
optional value written `anyOf: [X, {"type": "null"}]` (pydantic's form), so
`Scripts/derive_openapi.py` rewrites only that pattern into the equivalent OpenAPI 3.1
form and records the SHA-256 of contracts/openapi.json in `info.x-source-sha256`.
The test `ContractSyncTests.derivedDocumentMatchesTheContract` fails as soon as the
contract changes without re-deriving. After any API change:

```
python3 -I ios/CreativeAIStudioAPI/Scripts/derive_openapi.py           # from the repository root
python3 -I ios/CreativeAIStudioAPI/Scripts/derive_openapi.py --check   # CI-style check
```

(A symbolic link was the first choice; it was abandoned because of the dropped optional
fields. If the exporter emits `type: [X, "null"]` itself, see
docs/research/native-api-contracts.md item 1, the derived file becomes a plain copy.)

Test samples are real responses of the backend, regenerated with
`backend/.venv/bin/python ios/CreativeAIStudioAPI/Scripts/capture_samples.py`.

## Hand-written client layer (CreativeAIStudioClient)

* `APIConfiguration`, `APIClientFactory`: server URL, device name, URLSession transport
  (swift-openapi-urlsession), RFC 3339 dates with or without fractional seconds.
* `AuthenticationMiddleware`: bearer token on protected operations only; on 401, one
  refresh shared by all concurrent requests (`TokenRefresher`), one retry, request body
  replayed; refresh refused -> tokens cleared, `onSessionExpired` called, 401 returned.
* `APIError` / `APIErrorCode`: ErrorResponse mapped to stable codes, with `details`,
  `received_bytes` and `current_version`.
* `StudioService`: accounts, projects (If-Match), media (create, chunk upload to the
  signed URL, upload status, complete, jobs), operation log (append with
  client_operation_id, undo, redo) and photo state (`OperationsService`); account
  recovery (password reset request/confirm, verification e-mail resend/confirm:
  `AccountRecoveryService`); media record, signed download link and download of the
  original without bearer token (`MediaDownloadService`, `SignedFileURL`); video state,
  audio state and operation catalog (`StudioStatesService`); generation engines, list,
  get, create with Idempotency-Key, cancel (`GenerationsService`).
* `UploadPlan`, `ResumableUploader`: Content-Range chunks resumed from the server's
  received_bytes; recovers from offset_mismatch and expired signatures.
* `SHA256Hasher`: CryptoKit on Apple platforms, portable code elsewhere (NIST vectors).

## Build and test on Linux (verified)

Toolchain: Swift 6.4.3 for Ubuntu 24.04, from the official `swift:6.4.3-noble` image
on Docker Hub (linked from https://www.swift.org/install/linux/ as the official
container images, Apache-2.0). download.swift.org was blocked in the preparation
environment, so the image layers were downloaded from registry-1.docker.io, checked
against their sha256 digests and extracted outside the repository
(/home/user/.swift/rootfs), then used through chroot. On a normal machine use swiftly
or the tarball from swift.org, or `docker run -v "$PWD":/src -w /src swift:6.4.3-noble`.

```
cd ios/CreativeAIStudioAPI && swift build && swift test    # 49 tests
cd ios/CreativeAIStudio    && swift build && swift test    # 80 tests
```

Dependencies (resolved in Package.resolved, all from GitHub, no binary):
swift-openapi-generator 1.14.4, swift-openapi-runtime 1.13.4, swift-openapi-urlsession
1.4.0, swift-http-types 1.8.0 (Apache-2.0, Apple); build-time only through the
generator: OpenAPIKit (MIT), Yams (MIT), swift-argument-parser, swift-algorithms,
swift-collections (Apache-2.0).

## Photo studio core (CreativeAIStudioCore/Photo)

* `PhotoEditState` mirrors the backend photo state (schema_version 1: same fields, ranges,
  neutral defaults, JSON keys); `PhotoStateSnapshot` adds head_sequence and the applied
  and ignored sequences. An unknown schema_version is refused with a message.
* `PhotoOperation`: photo.source, photo.adjust, photo.crop, photo.rotate, photo.flip with
  the backend's validation rules and exact JSON parameters; `applying(_:)` folds an
  operation like the backend replay (absolute values, a crop replaces the whole crop).
* `PhotoRenderPlan`: ordered, pure-data steps (orient = flip then clockwise quarter
  turns; straighten with fill scale; crop mapped from source coordinates into the
  oriented frame; non-neutral adjustments). `PhotoRenderer` protocol; the CoreImage
  implementation (`CoreImagePhotoRenderer`) is Apple-only and never compiled yet; its
  slider-to-filter mappings are a first approximation to tune on a device.
* `PhotoToolRegistry`: the tools of contract v1; a tool can only be registered for an
  operation type the backend validates.
* `PhotoEditorModel`: preview while a slider moves, one commit on release with a fresh
  client_operation_id, commits/undo/redo serialized, sequence_conflict -> reload and
  resend once, a commit lost to the network kept for retry with the same id, undo/redo
  through the backend then reload, nothing_to_undo / nothing_to_redo handled.
* `PhotoStudioView` (UI target): viewer with zoom/pan, tool panel, undo/redo/retry;
  not yet linked from the project screen (needs the media download and decoding).

## Application structure and studios (CreativeAIStudioCore)

* Navigation (`Navigation/AppNavigation.swift`): `AppTab` (Projects, Media, Studios,
  Account), one stack per section (`AppRoute`), `DeepLink` parsing
  (`creativeaistudio://projects/{id}[/studio/{photo|video|audio}]`,
  `creativeaistudio://studios/generation`, and the backend's e-mail links
  `/account/verify-email?token=` and `/account/reset-password?token=` on https),
  `NavigationModel` (deep links, studio availability by project kind, restoration of
  the selected tab and stacks through `NavigationStateStore`; tokens are never stored;
  damaged or incoherent snapshots start at the root).
* Shared operation-log editor (`Studio/OperationLogEditor.swift`):
  `OperationLogEditor<State: EditableState>` holds what PhotoEditorModel did (optimistic
  preview, serialized commits with client_operation_id, sequence_conflict reload and one
  resend if the edit still applies, retry with the same id, undo/redo through the
  backend). `PhotoEditorModel` now wraps it; `VideoEditorModel` and `AudioEditorModel`
  are the same editor over `VideoEditState` / `AudioEditState`. `APIOperationLog`
  connects any studio to the API (operation log + state endpoint).
* Video: `VideoEditState` (VideoState schema 1: clips ordered like the server, derived
  durations), `VideoOperation` (video.clip_add/trim/move/split/remove/volume with the
  backend's validation and exact JSON, explicit `out_ms: null`), local replay identical to
  the server's (checked against real samples), timeline refusals (unknown clip, id in use,
  split outside the clip, 500 clips). Media duration checks stay on the server.
* Audio: `AudioEditState` (AudioState schema 1), `AudioOperation`
  (audio.source/gain/fade/trim/region_set/region_remove; labels trimmed, 100 code points).
* Photo source: `PhotoSourceLoader` (media record, ready check, format check before
  download, size limit, signed download, SHA-256 check against the record, cache keyed
  by id and checksum, decoding through `PhotoDecoder`). `CoreImagePhotoDecoder`
  (ImageIO/CoreImage, HEIC decoded natively) is Apple-only. Unsupported formats give
  a clear message; the original is never changed.
* Generation: `GenerationModel` (capabilities; with no engine: "Generation is not
  available on this server", nothing sent, nothing simulated; drafts validated like the
  backend; idempotent retry; cancel; polling of active generations).
* Accounts: `AccountRecoveryModel` + `PasswordResetForm`; `SessionModel.reloadAccount()`.
  Token refresh stays in the API package's middleware (tested there).
* Media: `Media.previewStatus` / `MediaLibraryModel.previewStatus(of:)` from
  Media.preview (HEIC, video, audio: decoded on the device, original kept).
* UI target (not compiled): `MainSections` tab view bound to NavigationModel,
  `onOpenURL`, project detail with studio buttons, `PhotoStudioScreen` (loader + photo
  studio), `VideoStudioView` (timeline placeholder drawing the real clips, AVPlayer on the
  clip under the playhead), `AudioStudioView` (waveform placeholder, AVPlayer),
  `GenerationView`, `AccountSectionView` and password reset sheet. project.yml registers
  the `creativeaistudio` URL scheme (universal links need an associated domain, i.e. the
  paid program: not configured).

## Open the application on the owner's Mac (free)

Needs: a Mac with Xcode from the Mac App Store (free) and an Apple Account. No paid
Apple Developer Program membership is needed to run on your own iPhone: with a Personal
Team, "Provisioning profiles that enable apps to be installed on a device will expire 7
days from issuance" and up to 3 apps per device
(https://developer.apple.com/help/account/basics/about-your-developer-account, read
2026-12-07). TestFlight, App Store and push notifications need the paid program.

Option A, XcodeGen (MIT, free):
1. `brew install xcodegen` (or build it from https://github.com/yonaskolb/XcodeGen).
2. `cd ios/CreativeAIStudio && xcodegen generate`, then open CreativeAIStudio.xcodeproj.
3. Target CreativeAIStudioApp > Signing & Capabilities: choose your Personal Team and a
   unique bundle identifier; run on the simulator or your iPhone.

Option B, without XcodeGen:
1. Xcode > File > New > Project > iOS App (SwiftUI), name CreativeAIStudio, save it in
   ios/CreativeAIStudio/ (ios/.gitignore excludes xcuserdata and DerivedData; whether
   to commit the .xcodeproj is a later decision).
2. Delete the template's App and ContentView files; add App/CreativeAIStudioApp.swift.
3. File > Add Package Dependencies > Add Local... > ios/CreativeAIStudio; add the
   products CreativeAIStudioUI and CreativeAIStudioCore to the app target.
4. Add the Info.plist key NSPhotoLibraryUsageDescription; set your Personal Team.

At first launch, enter the backend address in Settings (https, or http on a local
network address for development, e.g. http://192.168.1.20:8000 with
`uvicorn ... --host 0.0.0.0`).

## What is verified and what is not

Verified on Linux (swift build and swift test pass, no warnings):
* client generation from the contract, decoding of 41 real backend responses (photo operations, undo/redo and photo state included), error
  mapping, middleware (bearer, single shared refresh, retry, session expiry), date
  handling, contract drift checks, upload plan and resumable uploader, SHA-256;
* application core: session (sign-in, sign-up, restore, offline sign-out), forms,
  projects list pagination, creation, trash, rename with version conflict, settings
  validation and storage, media library uploads with a persisted queue resumed after an
  interruption, error messages;
* photo studio core: state decoding of real backend samples, operation validation and
  JSON, render plan geometry, tool registry, editor model against an in-memory backend
  with the server's sequence, idempotency and undo/redo rules;
* video and audio cores (local replay equal to the real server states), the generic
  editor with both, photo source loader with fakes, navigation and deep links,
  generation model, account recovery, media preview statuses; StudioService calls
  against 24 more real backend samples (video/audio operations and states, catalog,
  engines, generation without engine, download link).

Not verified (needs macOS and Xcode):
* CoreImagePhotoRenderer (CoreImage) and its filter mappings; CoreImagePhotoDecoder
  (ImageIO, HEIC); AVFoundation playback in the video and audio skeletons;
* everything under Sources/CreativeAIStudioUI (SwiftUI, PhotosUI) and
  App/CreativeAIStudioApp.swift: written against the iOS 17 SDK, never compiled;
* KeychainTokenStore (Security framework) and the CryptoKit branch of SHA256Hasher;
* project.yml (XcodeGen was not run; the .xcodeproj is not committed);
* URLSessionTransport against a real server over the network, background URLSession
  uploads (the foreground ResumableUploader is what exists today), localization
  (English strings only; a String Catalog is to be added in Xcode), accessibility on
  device.
