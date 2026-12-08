# web: video-studio

Branch: claude/web-video-studio
Features: first functional Video Studio (web client of the video.* operations and GET video-state).
Status proposed: Video Studio module `not_started` -> `in_progress` (coordinator: `src/config/modules.ts`, not changed by this track). Timeline editing works end to end; preview is browser playback only (no export, no effects).

## Changes
- Routes: `src/app/video-studio/page.tsx` (video + mixed projects, "New video project"; static, wins over `[module]`) and `src/app/video-studio/[projectId]/page.tsx` (editor, client view in `<Suspense>`).
- `src/types/video.ts`: aliases of the generated VideoState / VideoClipState, limits (8 tracks, 500 clips, gain -60..12 dB, 24 h), video error codes.
- `src/services/projects/` (small, additive): `getVideoState` + `projectPaths.videoState`, `parseVideoState`; `describeProjectError` actions `video_state`/`video_edit` and messages for not_a_video_project, media_not_a_video, time_outside_media, time_outside_clip, clip_not_found, clip_already_exists, too_many_clips (media_not_found / media_not_ready say "video" for video edits).
- `src/modules/video-studio/model/` (pure, unit-tested):
  - `timeline.ts`: timeline state mirroring the backend; replay mirror of `projects_video._apply` (ignored operations reported); time math with unknown media lengths (`sourceEnd`, `clipLength`, `clipSpan`, `timelineDuration`, `displayEnd`); playback lookup (`playbackAt`: top track wins, later start wins on a track, next boundary); snapping (`snapCandidates`, `snapTime`, `snapMove`); `splitPoint`; trims (`trimStartTo`, `trimEndTo`, `validateTrim`); `clampMove`, `placeNewClip`; dB -> preview volume; zoom levels, ruler steps, timecodes.
  - `operations.ts`: builders with absolute values (clip_add/move/trim/split/remove/volume), merge of consecutive moves/trims/volume of one clip, history descriptions.
  - `edit-session.ts`: `VideoEditSession` store — video-state is the truth; operations checked locally with the replay mirror, queued optimistically, debounced (300 ms, or immediate for add/split/remove), sent one at a time with base_sequence and a client_operation_id; sequence_conflict -> reload, one rebase only if the operation still applies; other errors drop the queue and reload; undo/redo flush first.
- `src/modules/video-studio/media-sources.ts`: per media: library record, signed download URL (renewed before expiry), length read from `<video preload="metadata">` (the server stores no video duration), problems `decode` / `network` / `missing` / `blocked` (CSP violation detected via `securitypolicyviolation`).
- `src/modules/video-studio/use-timeline-player.ts`: one `<video>` element follows the playhead (switches source per clip, seeks on drift, waits while buffering, gaps run on the clock, undecodable clips skipped).
- Components: `video-editor-view.tsx` (toolbar Undo/Redo/Add clip, preview + transport, clip inspector: nudge, track up/down, start at playhead, split, trim start/end to playhead, volume slider, mute, remove; history; keyboard Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, Ctrl+Y, Space/K, S, Delete, [ ]), `timeline-view.tsx` (ruler as a keyboard slider, tracks V1..V8, clips as buttons with arrow-key moves, drag move with snapping (touch: only the selected clip drags so swipes scroll), 44 px trim handles with keyboard trims, playhead follow), `clip-picker.tsx` (ready videos of the library or upload), `video-projects-view.tsx`, `history-list.tsx`, `video-icons.tsx` (module-local SVG).
- e2e: `e2e/video-studio.spec.ts` (14 tests x desktop/mobile), `e2e/support/mock-video-api.ts` (independent replay + backend checks), `e2e/fixtures/clip-red-2s.webm`, `clip-blue-3s.webm` (ffmpeg color sources, VP8, 1-2 KB), `e2e/video-studio-live.spec.ts`. `e2e/backend-connection.spec.ts`: the navigation test now uses Color Grading as the not-started module.
- Unit: `tests/unit/video-studio-model.test.mjs`, `tests/unit/video-studio-session.test.mjs`.

## Interfaces
- Endpoints added or changed: none. Events, environment variables, migrations: none. No new dependency.

## Coordinator action needed
- **CSP**: `src/config/security-headers.ts` has no `media-src`, so `default-src 'self'` blocks `<video>` from loading the signed file URL of the API origin: the preview cannot play in the app as configured. Proposed: add `"media-src": ["'self'", apiOrigin, "blob:"]` (and a unit test in `tests/unit/security-headers.test.mjs`). Until then the editor says "Video playback is blocked by the app's security settings" (e2e covers it) and every edit still works; e2e preview tests use `bypassCSP`.
- Module status: video-studio -> in_progress.

## Tests run (commands and results)
- `npm run test:unit`: 250 passed, 0 failed (new: video-studio-model 27, video-studio-session 12).
- `NEXT_PUBLIC_API_URL=http://127.0.0.1:8501 npm run typecheck`: no error. `npx eslint src e2e tests`: no problem.
- `E2E_FRONTEND_PORT=3501 NEXT_PUBLIC_API_URL=http://127.0.0.1:8501 PUBLIC_API_URL=http://127.0.0.1:8501 npx playwright test e2e/video-studio.spec.ts`: 27 passed, 1 skipped (mouse drag on mobile); `--repeat-each=3`: 81 passed.
- Same env + `e2e/photo-studio.spec.ts e2e/projects.spec.ts e2e/dashboard.spec.ts e2e/media-library.spec.ts` (shared projects service touched): 121 passed, 1 skipped.
- Live, same env + `DATABASE_URL=postgresql+psycopg://cas@localhost:55432/cas_l4_video REDIS_URL=redis://localhost:56379/4 CORS_ORIGINS=http://localhost:3501` after `alembic upgrade head`: `e2e/video-studio-live.spec.ts e2e/backend-connection.spec.ts`: 14 passed (a first run on a cold dev server timed out on sign-up and navigation; passed on the rerun).
- `python3 scripts/check_scope.py --base claude/integration-1d`: all files within track web.

## Limits and manual validation needed
- No export, no effects, no transitions, no audio-only tracks; >0 dB gains are saved but the browser preview caps at the original level (HTMLMediaElement volume <= 1).
- HEVC/MOV clips play only where the browser decodes them (Safari); others get a clear message, the original is unchanged.
- A clip whose length is unknown (no metadata) is drawn 5 s wide with a dashed edge and "Length unknown"; its right trim handle is hidden.
- Same-track overlaps are allowed (as in the backend v1); the top track wins in the preview.
- Manual check needed on a real iPhone (Safari autoplay/seek behaviour, touch drag).
