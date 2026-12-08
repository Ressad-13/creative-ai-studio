# web: audio-generation

Branch: claude/web-audio-generation
Features: AUD-001, AUD-003, AUD-004, AUD-015, AUD-016, PRJ-007, PRJ-013 (web client of the audio studio); AIG-001, AIG-008, AIG-009, AIG-010, AIG-017 (web page of image generation)
Status proposed for each feature:
- AUD-001 Audio import (web): IN_PROGRESS. You choose a ready audio media or upload one, and the browser decodes it. e2e `chooses a ready recording as audio.source…`, `uploads a new recording and uses it as the source`, `explains when the browser cannot decode the recording…`; live `an audio project is edited through the real API…`.
- AUD-003 Waveform visualization: IN_PROGRESS. Web only (canvas, zoom, scroll, playhead). Unit `waveform peaks`, `waveform viewport`; e2e `…draws the waveform`, `zooms in with the keyboard and the buttons…`.
- AUD-004 Trim, AUD-015 Fade in, AUD-016 Fade out: IN_PROGRESS. Preview playback only, no export. Unit `playback plan`, `audio operation registry` suites; e2e `gain and fades are sent as absolute…`, `trim handles move with the keyboard…`, `plays the preview and moves the playhead…`.
- Regions (labelled ranges, audio.region_set/remove): e2e `creates a region from a selection, renames, resizes and removes it`.
- PRJ-013 / PRJ-007 for audio (non-destructive model, undo/redo): IN_PROGRESS. Unit `audio edit session`; e2e `undo and redo with the buttons and the keyboard`; live test.
- AIG-001/008/009/010/017: IN_PROGRESS. The client is complete, but no engine is configured on any server, so nothing is generated. e2e `without an engine: says image generation is not available and shows no form`, `with an engine: validates like the backend, then sends the request`, `shows the statuses reported by the API and cancels an active generation`; unit `image request validation (backend rules)`, `generation service`.
- Module statuses (src/config/modules.ts, coordinator file, not changed here): "audio-studio" could become `in_progress`. "image-generation" should stay `not_started` or be marked to say that the page exists but no engine is configured. Coordinator decision.

## Changes
- Routes:
  - `src/app/audio-studio/page.tsx` lists audio and mixed projects and creates new ones, with a kind choice.
  - `src/app/audio-studio/[projectId]/page.tsx` holds the editor.
  - `src/app/image-generation/page.tsx`.
  - These static routes take precedence over `[module]`.
- `src/types/audio.ts` and `src/types/generation.ts`: aliases of the generated schemas.
- `src/services/projects/` (small additive changes):
  - `projectPaths.audioState` and `getAudioState`.
  - `parseAudioState`.
  - The audio actions `audio_state` and `audio_edit` in `describeProjectError`, with messages for not_an_audio_project, media_not_audio, media_not_found, media_not_ready, time_outside_media, region_not_found and too_many_regions. These messages apply to audio actions only; photo messages are unchanged.
- `src/services/generation/`:
  - Parsers for capabilities, generations and the list.
  - `validation.ts` checks requests with the backend rules: prompt of 1 to 2000 code points after stripping; negative prompt of at most 1000; an aspect ratio from the list, or width and height together (64 to 2048, multiple of 8), never both; steps 1 to 150; seed 0 to 2^32-1; guidance 0 to 30. It also maps 422 locations to form fields.
  - `generation-api.ts`: engines, list (kind filter, cursor), get, createImage, cancel, and `describeGenerationError`.
- `src/modules/audio-studio/model/` is pure and unit-tested:
  - `state.ts`: the edit state, which mirrors audio-state.
  - `operations.ts`: the registry of audio.* operations. It validates with the backend's rules, applies operations the way the backend replays them (unknown region or more than 500 regions: no change), turns a state difference into operations (removals before additions), and merges queued operations per type and per region. It also formats times and describes operations.
  - `waveform.ts`: base min/max peaks over all channels, computed in chunks and capped at 2M buckets; resampling per pixel column at any zoom; an LRU `MemoryCache`.
  - `timeline.ts`: fit, zoom around a point, scroll clamp, time ↔ pixel conversion, reveal, keyboard steps and grid.
  - `playback.ts`: dB → linear gain, the trimmed range, fades shortened in proportion when they do not fit, the gain envelope and the start position.
  - `edit-session.ts`: `AudioEditSession`, same design as `PhotoEditSession`. Optimistic draft and queue, 250 ms debounce, base_sequence = head with client_operation_id, one rebase after a sequence_conflict, and the queue is dropped and the state reloaded on another refusal. Undo and redo send the queue first.
- `src/modules/audio-studio/audio-engine.ts`:
  - One shared AudioContext.
  - `decodeAudioData`, including the callback form for older Safari.
  - Peaks computed in chunks.
  - A cache of decoded recordings per media id (2 entries).
  - `PreviewPlayer`, built from AudioBufferSourceNode and GainNode with the envelope scheduled.
- `use-source-audio.ts` fetches the signed download URL, then decodes. Errors are reported as network, missing, decode or unsupported, and the original is kept. The editable length is the decoded length, bounded by the media's `duration_ms` when the server knows it.
- Components:
  - `audio-editor-view.tsx`: toolbar with Play/Stop, Undo, Redo and Change recording, plus the playhead time. Keyboard: Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, Ctrl+Y. A notice area. Tabs for Levels, Trim and Regions. History panel.
  - `waveform-view.tsx`:
    - The canvas shows grid, regions, selection, the original peaks faint with the edited level on top (orange when it clips), dimmed trimmed-out parts and the playhead.
    - The trim and region handles are 44 px `role="slider"` elements: drag, or arrows, Shift, Home and End.
    - On the waveform, a drag selects a range and a tap seeks or selects a region. Dragging the selected region moves it.
    - Zoom with the buttons, +/−/0 or Ctrl/⌘+wheel. Scroll with a Position slider or a horizontal wheel.
  - `edit-panels.tsx`: gain and fade sliders, trim to selection and reset trim, regions (add from selection, label input, select, remove).
  - Also `audio-source-picker.tsx`, `audio-projects-view.tsx`, `history-list.tsx` and `audio-icons.tsx` (SVG icons local to the module).
- `src/modules/image-generation/components/image-generation-view.tsx`:
  - It calls GET /engines first.
  - With no image kind (the default), it shows "Image generation is not available on this server" and no form.
  - With an engine, it shows the validated form and the user's image generations with their API statuses. Progress appears only as reported by the engine. Active items are re-read every 4 s. Cancel is available, and a 503 generation_engine_unavailable triggers a new check of the engines.
- e2e:
  - `e2e/audio-studio.spec.ts`: 13 tests × desktop/mobile, with a real PCM WAV generated by `e2e/support/wav.ts`.
  - `e2e/image-generation.spec.ts`: 6 tests × 2.
  - `e2e/audio-studio-live.spec.ts`: real backend and worker.
  - Mocks: `e2e/support/mock-audio-api.ts` and `e2e/support/mock-generation-api.ts`.
- Unit tests: `tests/unit/audio-studio-model.test.mjs`, `tests/unit/audio-studio-session.test.mjs`, `tests/unit/image-generation.test.mjs`.

## Interfaces
- Endpoints added or changed: none. The client uses audio-state, operations, undo, redo, media and /api/v1/generations.
- Events, environment variables, migrations: none. No new npm dependency.

## Tests run (commands and results)
- `npm run test:unit`: 262 passed, 0 failed.
- `NEXT_PUBLIC_API_URL=http://127.0.0.1:8601 npm run typecheck`: no error. `npx eslint src e2e tests`: no problem.
- `E2E_FRONTEND_PORT=3601 NEXT_PUBLIC_API_URL=http://127.0.0.1:8601 PUBLIC_API_URL=http://127.0.0.1:8601 npx playwright test e2e/audio-studio.spec.ts e2e/image-generation.spec.ts e2e/photo-studio.spec.ts e2e/projects.spec.ts`: 90 passed. This covers the audio and image specs on desktop and mobile, plus a regression run of photo and projects, because the projects services changed.
- Live test (same env plus `DATABASE_URL=postgresql+psycopg://cas@localhost:55432/cas_l4_audio REDIS_URL=redis://localhost:56379/5 CORS_ORIGINS=http://localhost:3601`, after `alembic upgrade head`) with `npx playwright test e2e/audio-studio-live.spec.ts`: 2 passed.

## Limits and manual validation needed
- Preview only: gain, fades and trim are applied while playing in the browser. Nothing is exported or rendered on a server.
- Decoding depends on the browser. AAC, Ogg and FLAC are not readable everywhere: the page shows a clear message and keeps the original. Very long recordings are decoded fully in memory (AudioBuffer). The peaks are chunked, but decoding is not.
- Manual check needed on a real iPhone (Safari): playback through the mute switch or silent mode, touch dragging of handles and regions (CI only emulates touch), and AAC/M4A decoding.
- The zoom is limited to 1 ms per pixel, or to the base peak resolution for very long files. There is no pinch zoom; use the buttons.
- Fades longer than the trimmed length are shortened in proportion in the preview (contract: "a player shortens fades"), but the stored values stay as sent.
- Image generation:
  - No engine is configured by default, so in practice the page shows "not available".
  - The request is not resent automatically, and there is no Idempotency-Key: the backend's CORS `allow_headers` does not include that header. Adding it is a backend/coordinator change.
  - Results link to the media library. There is no inline preview.
- The audio project list filters kinds on the client side, the same limit as the photo studio.
- The audio editor imports the photo studio's generic `Slider` component (`src/modules/photo-studio/tools/slider.tsx`). It could move to `src/components/ui` later.
