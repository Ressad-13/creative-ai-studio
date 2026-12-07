# web: photo-studio

Branch: claude/web-photo-studio
Features: PHO-001, PHO-002, PHO-003, PHO-004, PHO-006, PHO-011, PHO-012, PHO-014, PHO-016, PHO-017, PHO-019 to PHO-026, PRJ-007, PRJ-013 (web client of the photo studio)
Status proposed for each feature:
- PHO-011 Crop, PHO-012 Rotate (90° and straighten), PHO-014 Flip: IN_PROGRESS (preview only, no export yet) — e2e `rotates, flips and crops to an aspect ratio; the preview follows`, `the crop frame moves with the keyboard…`; unit `render geometry` suite incl. `pins the order of the geometry (iOS core)…`.
- PHO-016/017/019 to PHO-026 Exposure, contrast, highlights, shadows, whites, blacks, temperature, tint, vibrance, saturation: IN_PROGRESS (preview only, no export) — e2e `adjusts exposure locally, commits on release…`; unit `render pipeline: pixel steps`.
- PHO-001/002/003/004 Import JPEG/PNG/WebP/TIFF, PHO-006 HEIC: IN_PROGRESS — import = choose a ready library image or upload one, decoded in the browser; HEIC only where the browser decodes it (clear message otherwise, e2e `explains when the browser cannot decode the original (HEIC)…`). e2e `chooses a ready image…`, `uploads a new photo and uses it as the source`, live test.
- PRJ-013 non-destructive edit model (web), PRJ-007 undo/redo in the editor: IN_PROGRESS — unit `photo edit session` suites; e2e `undo and redo with the keyboard…`, `nothing_to_undo disables Undo; a conflict on append…`; live `a photo project is edited through the real API…`.

## Changes
- Routes: `src/app/photo-studio/page.tsx` (photo projects list + "New photo project"; static, wins over `[module]`) and `src/app/photo-studio/[projectId]/page.tsx` (editor, client view in `<Suspense>`).
- `src/types/photo.ts`: aliases of the generated PhotoState schemas and the photo error codes.
- `src/services/projects/`: `getPhotoState` (GET photo-state, validated by `parsePhotoState`), `appendEdit` (base_sequence, caller-provided client_operation_id kept for the single resend after a transport failure; sequence_conflict returned as a value), `projectPaths.photoState`; `describeProjectError` messages for not_a_photo_project, media_not_found, media_not_an_image, media_not_ready, invalid_operation_parameters, unknown_operation_type.
- `src/modules/photo-studio/model/` (pure, no DOM, unit-tested):
  - `state.ts`: `PhotoEditState` mirroring the backend photo state; neutral defaults, equality.
  - `operations.ts`: operation registry, one definition per photo.* type (parameters, defaults, ranges, steps, backend-identical validation, apply with absolute values, diff state→operations, merge, history description, render stage).
  - `geometry.ts`: render order of the iOS core — flip, clockwise quarter turns, straighten zoomed to fill (no empty corner), crop (stored normalized to the original, converted into the turned frame with `orientRect`), then adjustments. `outputToSource` is the inverse of the canvas transform (pins the order in tests). Crop helpers: aspect presets, corner/move drag with ratio, oriented↔original conversion.
  - `render.ts`: `RenderStep` interface (id, isIdentity, prepare → kernel on RGBA buffers) and the three adjust steps (exposure + white balance in linear light via LUTs; tone: black/white points, contrast, highlights/shadows; color: vibrance, saturation); `createRenderPlan`.
  - `viewport.ts`: fit, zoom around a point (fit..800 %), 100 %, pan clamping, wheel and pinch steps.
  - `edit-session.ts`: `PhotoEditSession` store — backend photo-state is the truth; local preview while a control moves; commit on release → photo.* operations queued, merged per type, sent after a 250 ms debounce one at a time with base_sequence = head and a client_operation_id; sequence_conflict → reload + one rebase; other errors drop the queue and reload; undo/redo flush first, map nothing_to_undo/nothing_to_redo/sequence_conflict, then reload photo-state and a short history.
- `src/modules/photo-studio/canvas-renderer.ts`: Canvas 2D transforms + ImageData pixel steps (preview long edge 2048 px, 1024 px while dragging); browser decoding (createImageBitmap, `<img>` fallback).
- Components: editor shell (`photo-editor-view.tsx`: toolbar Undo/Redo/Before-after/Change photo, Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, Ctrl+Y, `\` before/after, save status, notices, history list), `photo-viewer.tsx` (zoom buttons, wheel/trackpad, pinch, drag pan, keyboard + − 0 1 arrows, double-click), `source-picker.tsx` (ready library images, upload through the media UploadQueue attached to the project), `photo-projects-view.tsx`, `history-list.tsx`, `photo-icons.tsx` (module-local SVG icons).
- Tools: `tools/types.ts` + `tools/registry.ts` (shell-independent tool contract: Panel, optional viewer Overlay, viewer mode), `adjust-tool.tsx`, `crop-tool.tsx` (presets Free/1:1/4:5/3:2/4:3/16:9, swap orientation, drag frame and corners, keyboard), `transform-tool.tsx` (rotate left/right, straighten, flips). No AI or placeholder tool.
- e2e: `e2e/photo-studio.spec.ts` (13 tests × desktop/mobile), `e2e/support/mock-photo-api.ts` (projects/operations/undo/redo/photo-state mock), `e2e/photo-studio-live.spec.ts` (real backend + worker). `e2e/support/mock-media-api.ts`: the original-file route now sends CORS headers (like the real backend) and accepts a `fileBody` option.
- Unit: `tests/unit/photo-studio-model.test.mjs`, `tests/unit/photo-studio-session.test.mjs`.

## Interfaces
- Endpoints added or changed: none (uses existing photo-state, operations, undo/redo, media).
- Events, environment variables, migrations: none.

## Tests run (commands and results)
- `npm run test:unit`: 211 passed, 0 failed.
- `npx tsc --noEmit -p .` (after `next typegen`): no error. `npx eslint src e2e tests`: no problem.
- `E2E_FRONTEND_PORT=3201 NEXT_PUBLIC_API_URL=http://127.0.0.1:8201 npx playwright test e2e/photo-studio.spec.ts`: 26 passed (desktop + mobile).
- Same env + `PUBLIC_API_URL=http://127.0.0.1:8201 DATABASE_URL=… REDIS_URL=… CORS_ORIGINS=http://localhost:3201 npx playwright test e2e/photo-studio-live.spec.ts`: 2 passed.
- `npx playwright test e2e/media-library.spec.ts e2e/projects.spec.ts --project=desktop` (shared mock changed): 26 passed.

## Limits and manual validation needed
- Preview only: no export, and the preview is computed at most 2048 px on the long edge, so "100 %" upsamples larger originals.
- The adjustment formulas are this client's; they must be matched with the iOS core and a future server renderer for identical results (geometry order already aligned with iOS).
- HEIC: decoded only by browsers that support it (Safari); elsewhere a message, original kept. Manual check on a real iPhone (Safari) needed, also pinch zoom and crop dragging on touch (only emulated in CI).
- Redo stays enabled after a redo when the head is a history.revert; the API then answers nothing_to_redo and the button is disabled.
- The project list filters photo projects client-side (the API has no kind filter), so a page can hold none while more pages exist.
- Live e2e needs `PUBLIC_API_URL` to match the backend port used for the test (signed upload URLs).
