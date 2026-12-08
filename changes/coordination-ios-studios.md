# coordination: ios-studios

Branch: claude/coordination-ios-studios
Features: CLD-002 (Swift client), UIX-004 (iOS structure), PRJ-013 / PRJ-007 (iOS client parts), iOS foundations for the Photo, Video, Audio and AI Generation studios, ACC (iOS recovery flows), MED (preview status)
Status proposed for each feature: all IN_PROGRESS — the Linux-testable core is done and tested, the SwiftUI/CoreImage/AVFoundation layer was never compiled (no macOS).
- CLD-002: StudioService covers account recovery, media record/download, video/audio states, operation catalog and generation — ios/CreativeAIStudioAPI StudiosServiceTests (7 tests, 24 new real backend samples).
- Navigation and deep links: DeepLinkTests (3), NavigationModelTests (4).
- Video/Audio studio cores: VideoOperationTests (5), VideoEditorTests (6), AudioOperationTests (4), AudioEditorTests (1), GenericEditorTests (1); local replay equals the real server states (video_state, audio_state samples).
- Photo Studio wiring: PhotoSourceLoaderTests (3); PhotoEditorModel now runs on the shared editor (existing 13 PhotoEditorModelTests unchanged and passing).
- Generation: GenerationModelTests (4) — no engine: "not available on this server", nothing sent.
- Accounts: AccountFlowTests (3). Media preview: MediaPreviewTests (1).

## Changes
- ios/CreativeAIStudioAPI: protocols AccountRecoveryService, MediaDownloadService, StudioStatesService, GenerationsService implemented by StudioService (StudioService+Studios.swift); SignedFileURL; aliases for VideoState, AudioState, OperationCatalog, Generation*, SignedLink, MediaPreview; APIErrorCode for video/audio/generation codes. capture_samples.py: `capture_studios` (operation catalog, download link, video and audio projects with real operations and states, 409 not_a_video/not_an_audio_project, engines, list, 503 generation_engine_unavailable). The ready video/audio media rows are inserted directly in the capture database (the server never decodes video/audio; same approach as backend/tests/test_operations_video.py); every response is still produced by the real app. The 41 existing samples were restored to their committed content.
- ios/CreativeAIStudio Core: Studio/OperationLogEditor (generic editor, StateSnapshot, OperationLogBackend, APIOperationLog), Studio/StudioParameters, Studio/StudioEditors (VideoEditorModel/AudioEditorModel, appendClip, split at playhead, addRegion); Video/*, Audio/*; Photo/PhotoSourceLoader (+ CoreImagePhotoDecoder, Apple-only); PhotoEditorModel refactored onto the generic editor (public API unchanged, `editor` exposed; PhotoStateSnapshot is now StateSnapshot<PhotoEditState>); Navigation/AppNavigation; Generation/GenerationModel; Accounts/AccountRecoveryModel, SessionModel.reloadAccount; Media/MediaPreviewStatus, MediaLibraryModel.previewStatus and polling on pending previews; UserMessage for the new codes; AppEnvironment.videoEditing/audioEditing/originalsCache.
- ios/CreativeAIStudio UI (not compiled): RootView/MainSections (Projects, Media, Studios, Account) on NavigationModel with onOpenURL and restoration; ProjectRouteView/StudioView; ProjectDetailView studio buttons; PhotoStudioScreen; VideoStudioView, AudioStudioView, GenerationView, AccountSectionView, PasswordResetSheet; library preview messages. project.yml: `creativeaistudio` URL scheme.
- ios/README.md updated.

## Interfaces
- Endpoints: none added or changed (contracts/openapi.json untouched, derived copy in sync). Only endpoints present at 576fc9f are used.
- Events, environment variables, migrations, dependencies: none.
- App URL scheme `creativeaistudio://` (projects/{id}[/studio/{kind}], studios/generation, media, account); the e-mail links /account/verify-email and /account/reset-password are parsed when opened as https links (universal links need an associated domain: not configured).

## Tests run (commands and results)
- Swift 6.4.3 (official swift:6.4.3-noble image through chroot).
- cd ios/CreativeAIStudioAPI && swift build && swift test: "Test run with 49 tests in 8 suites passed".
- cd ios/CreativeAIStudio && swift build && swift test: "Test run with 80 tests in 23 suites passed"; no warning in Core sources.
- python3 -I ios/CreativeAIStudioAPI/Scripts/derive_openapi.py --check: up to date.
- backend/.venv/bin/python ios/CreativeAIStudioAPI/Scripts/capture_samples.py: 65 samples; ruff check and ruff format --check on Scripts: passed.

## Limits and manual validation needed
- Not compiled anywhere: everything under CreativeAIStudioUI, CoreImagePhotoDecoder, CoreImagePhotoRenderer, AVFoundation playback. On a Mac: build, open each section, follow a creativeaistudio:// link, kill and relaunch (tab and stack restored), open a photo project with a HEIC source, a video project (timeline, split, mute, undo), an audio project, the Generation screen with no engine, the reset/verify links.
- Video/audio playback is a placeholder: one clip at a time (no composition), gain/fades not applied to playback, no real waveform (needs decoded samples). Clip media are picked only via appendClip (no media picker in the video view yet).
- Media duration checks (time_outside_media) and media type/readiness stay server-side; the editor shows the server's message.
- In a mixed project, undo/redo applies to the last edit of any namespace (backend rule).
- PhotoSourceLoader loads the whole original in memory (limit 200 MB); no downscaled preview yet.
