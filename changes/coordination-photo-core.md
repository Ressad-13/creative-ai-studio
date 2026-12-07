# coordination: photo-core

Branch: claude/coordination-photo-core
Features: PRJ-013, PRJ-007 (iOS client parts), CLD-002 (Swift client), UIX-004 (structure); iOS foundation for PHO-011, PHO-012, PHO-014, PHO-016, PHO-017, PHO-019 to PHO-025
Status proposed for each feature:
- CLD-002 IN_PROGRESS: StudioService now covers the operation log, undo/redo and photo state — ios/CreativeAIStudioAPI PhotoOperationsTests (6 tests on 16 new real backend samples).
- PRJ-013, PRJ-007 IN_PROGRESS (iOS core done and tested on Linux; UI never compiled): ios/CreativeAIStudio PhotoEditorModelTests (13), PhotoEditStateTests (4), PhotoOperationTests (3), StudioPhotoEditingServiceTests (1).
- PHO-011/012/014/016/017/019..025 stay NOT_STARTED: state, operations and render plan exist on iOS (PhotoRenderPlanTests 4, PhotoCropTests 1, PhotoToolRegistryTests 2), but no pixel rendering has been run (CoreImage not compiled here) and no web editor exists.
- UIX-004 IN_PROGRESS: PhotoStudioView skeleton added (not compiled).

## Changes
- ios/CreativeAIStudioAPI: `OperationsService` (appendOperation with client_operation_id, 200 replay accepted; undoOperation; redoOperation; photoState) implemented by StudioService; `PhotoStateResponse` alias; APIError gains `headSequence` (sequence_conflict body) and codes invalid_operation_parameters, unknown_operation_type, not_a_photo_project, media_not_found, media_not_an_image. Scripts/capture_samples.py captures photo samples on a separate photo project, after the existing ones (the existing samples were left unchanged).
- ios/CreativeAIStudio/Sources/CreativeAIStudioCore/Photo: PhotoEditState + PhotoStateSnapshot (mirror of the backend PhotoState, schema_version 1, tolerant decoding with neutral defaults, unknown schema_version refused), PhotoOperation (typed photo.source/adjust/crop/rotate/flip, backend validation rules, exact JSON parameters, `applying` = backend replay fold), PhotoRenderPlan + NormalizedRect + PhotoRenderer protocol, PhotoToolRegistry (tools of contract v1; only backend-registered operation types accepted), PhotoEditingService + StudioPhotoEditingService adapter, PhotoEditorModel (optimistic preview, serialized commits/undo/redo, conflict reload and single resend, retry with the same client_operation_id after a lost answer, nothing_to_undo / nothing_to_redo), Crop.centered for aspect presets, CoreImagePhotoRenderer behind `#if canImport(CoreImage)`.
- UserMessage: nothing_to_undo, nothing_to_redo, not_a_photo_project, unsupported photo state version. AppEnvironment.photoEditing.
- CreativeAIStudioUI/Photo/PhotoStudioView.swift: viewer (pinch zoom, pan, double tap reset), tool panel, slider/rotate/flip/crop-preset controls, undo/redo/retry, behind `#if canImport(SwiftUI) && canImport(CoreImage)`.
- docs/research/studios-first-work.md: first independent zero-cost work items for the Video, Audio and AI Generation studios, with owner decisions needed.
- ios/README.md: photo studio section, test counts, verified/unverified lists.

## Interfaces
- Endpoints added or changed: none (contracts/openapi.json untouched; the derived Swift copy already contained the operations, undo/redo and photo-state endpoints).
- Events, environment variables, migrations, dependencies: none.
- Rendering conventions chosen on iOS, to be shared with the web renderer (the backend stores values, not a pipeline): flip, then clockwise quarter turns; straighten (positive = clockwise) scaled to fill the frame; the crop, normalized to the source, is mapped into the oriented frame (it keeps framing the same content when the photo is turned or mirrored later); then adjustments. Please confirm or amend before the web editor starts (SYN-010).

## Tests run (commands and results)
- Toolchain: Swift 6.4.3 (official swift:6.4.3-noble image through chroot), merged with claude/integration-1d at defd149 (Media.preview).
- cd ios/CreativeAIStudioAPI && swift build (clean): "Build complete!", no warning in project sources; swift test: "Test run with 42 tests in 7 suites passed".
- cd ios/CreativeAIStudio && swift build (clean): "Build complete!", no warning in project sources; swift test: "Test run with 45 tests in 12 suites passed" (run 8 times, stable).
- python3 -I ios/CreativeAIStudioAPI/Scripts/derive_openapi.py --check: up to date.
- env -u DATABASE_URL backend/.venv/bin/python ios/CreativeAIStudioAPI/Scripts/capture_samples.py: 41 samples written (the 25 existing sample files restored to their committed content, 16 new photo/project samples kept).
- cd backend && .venv/bin/ruff check / ruff format --check ../ios/CreativeAIStudioAPI/Scripts: passed.
- python3 scripts/check_docs.py: OK.

## Limits and manual validation needed
- Not compiled anywhere: CoreImagePhotoRenderer (its slider-to-filter mappings are a first approximation to tune and to match with the web), PhotoStudioView. Manual on a Mac: build, open a photo project, move sliders (preview), release (one operation in the log), undo/redo, edit the same project from the web meanwhile (conflict path), cut the network during a commit (Retry button).
- PhotoStudioView is not yet linked from ProjectDetailView: it needs the source image (media download link + decoding on the device, ImageIO for HEIC) and a way to pick the photo.source media.
- Full-resolution rendering on each change in the skeleton; a downscaled preview pipeline is to come. Interactive crop handles are not written (aspect presets and reset only).
- canRedo is this device's knowledge (undos made here since the last edit); after another device's undo the server's nothing_to_redo answer corrects it.
- photo.source success could not be captured as a sample (the uploaded media stays `processing` without a worker in the capture script); media_not_ready is captured instead.
