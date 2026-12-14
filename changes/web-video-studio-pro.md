# web + backend-projects: video-studio-pro

Branch: claude/studio-video-pro
Features: multitrack Video Studio (video and audio tracks, track settings), titles and subtitles (SRT / WebVTT import and export), transitions, colour grading, keyframes, canvas preview and client-side export (MediaRecorder) saved as a new media.

## Backend (contract v1, additive)
- `backend/app/schemas/operations_video.py`: tracks 0..7 video, 8..15 audio (TRACK_COUNT 16); new types `video.track_set`, `video.clip_transition`, `video.clip_effects`, `video.clip_keyframes`, `video.text_add`, `video.text_update`, `video.text_remove`, `video.subtitles_import`; state adds `tracks`, `texts`, and per clip `media_kind`, `transition_in/out`, `effects`, `keyframes`.
- `backend/app/services/projects_video.py`: replay of the new types (split keeps the animation: keyframes cut and shifted, transitions kept on the outer edges); checks: audio media only on audio tracks (`media_not_a_video` on add, `audio_on_video_track` on move), `text_not_found`, `text_already_exists`, `too_many_texts`.
- Tests: `backend/tests/test_projects_video_pro.py` (36); `test_operations_video.py` (track 16 now invalid, exact states with the new fields) and one line of `test_operations_catalog.py` (track maximum 15).
- Generated: `contracts/openapi.json`, `src/types/api.generated.ts`, iOS openapi copy.

## Web
- Model (pure, unit-tested): `model/timeline.ts` (mirror of all types), `model/effects.ts` (keyframe interpolation linear / smoothstep, split, transitions, grading formulas of the CSS filters), `model/compose.ts` (frame at a time: layers, texts, voices), `model/subtitles.ts` (SRT / WebVTT parser and writers, import batches under 64 KiB), `model/operations.ts` (builders, merge, descriptions).
- Rendering: `engine.ts` (one media element per playing clip, master clock, WebAudio mix for the export), `render.ts` (canvas composition, filter or pixel fallback for Safari, text layout), `export.ts` (MediaRecorder WebM/MP4, real time), `use-timeline-player.ts` (canvas preview).
- UI: `components/panels.tsx` (clip transitions / colour / keyframes, text and track inspectors, AI tools "need an AI engine"), `components/io-panels.tsx` (subtitles import/export, export + download + save to library), timeline text lane, track labels V1..V8 / A1..A8.
- Tests: `tests/unit/video-pro-model.test.mjs`, `e2e/video-studio-pro.spec.ts`, fixture `e2e/fixtures/tone-2s.webm`; `e2e/support/mock-video-api.ts` replays the new types.

## Verification (2026-12-14)
- `npx tsc --noEmit -p .`, eslint on the module, `npm run test:unit` (388/388), backend `tests/test_projects_video*.py tests/test_operations*.py` on PostgreSQL (206 passed), contracts regenerated with no diff.
- e2e `video-studio.spec.ts`, `video-studio-pro.spec.ts` desktop + mobile (39 passed; mouse drag skipped on mobile) and `video-studio-live.spec.ts` desktop against the real backend with a migrated database (passed).

## Limits
- Export is real time (MediaRecorder): WebM (VP9/VP8 + Opus) in Chrome, Edge and Firefox; MP4 in Safari where `MediaRecorder` offers it. Without MediaRecorder or `canvas.captureStream` the export panel says so. WebKit is only checked in CI.
- Clip playback speed is not offered: it changes clip lengths in the backend replay (overlaps, split, trim) and in every timeline helper, which is more than a small addition.
