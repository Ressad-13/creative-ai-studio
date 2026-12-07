# Video, Audio and AI Generation studios: first independent work (backlog)

Status: proposal, 2026-12-07, for the coordinator. Nothing here is implemented.
Owner decisions applied: H.264/HEVC/AAC/HEIC are decoded on the client (iPhone, browser),
no server decode or encode of those formats for now, originals are always kept, no
dependency with unvalidated license obligations or costs, no paid API or service.

## What exists and can be built on (read in the code, 2026-12-07)

* Operation log: POST /api/v1/projects/{id}/operations accepts any namespaced type; only
  `photo.*` is validated (backend/app/schemas/operations_photo.py), `history.*` is
  reserved (backend/app/services/operations.py). `video.*` and `audio.*` are stored as
  free JSON objects (at most 64 KiB), with undo/redo/version restore already generic.
* Project kinds photo, video, audio, mixed (backend/app/schemas/projects.py); the photo
  state endpoint is the model for a per-kind state (backend/app/services/projects_photo.py).
* Media library: video/mp4, video/quicktime, video/webm and audio/mpeg, mp4, aac, wav,
  flac, ogg are accepted (backend/app/services/media.py ALLOWED_CONTENT_TYPES); the Media
  record has width, height, duration_ms and `preview {status, reason}` with reasons
  heic, video, audio = "the client decodes it" (backend/app/schemas/media.py).
* Jobs queue: register_handler, retries, cancellation, maintenance sweeps
  (backend/app/services/jobs.py); only `media.thumbnail` exists (Pillow, images only).
* Registry of modules: video-studio, audio-studio (roadmap phase 5), image-generation,
  video-generation, ai-assistant (phase 6), all "not_started" (src/config/modules.ts).
* Research already done: docs/research/ffmpeg-licensing.md (D3), heic-licensing.md.

## Video Studio

| # | Work item | Track | Depends on | Start now? |
|---|-----------|-------|------------|------------|
| V1 | `video.*` operation contract v1: registered types with validated parameters (e.g. timeline clip add/trim/split/move, absolute values like photo.*), and GET .../video-state replaying the log | backend | operations log, projects_photo.py as template | yes |
| V2 | Client-made poster frame: iOS (AVFoundation, part of the OS) and web (`<video>` + canvas) extract a frame and upload it as the media thumbnail | ios, web, backend (endpoint to accept a client thumbnail, already requested in native-api-contracts.md) | media library | yes, after the endpoint shape is agreed |
| V3 | Client-reported metadata (duration_ms, width, height) for video media, read by the player on the device, validated server-side for ranges only | backend, ios, web | Media fields exist | yes |
| V4 | Timeline UI skeleton reading video-state, playback with the platform player (no server render) | web, ios | V1 | after V1 contract is fixed |
| V5 | Export | — | needs an owner decision | no |

Owner decisions needed: export/render (client-side AVFoundation export on iOS and
WebCodecs in browsers, or a server FFmpeg build per ffmpeg-licensing.md option 2, or
none for now); which browsers must play HEVC (support varies by browser, to be checked
on each target, not assumed); whether container parsing on the server (reading MP4/MOV
boxes for duration without decoding any codec) is allowed as an alternative to V3.

## Audio Studio

| # | Work item | Track | Depends on | Start now? |
|---|-----------|-------|------------|------------|
| A1 | `audio.*` operation contract v1 (gain, fade in/out, trim, region list; absolute values) and GET .../audio-state | backend | operations log | yes |
| A2 | Waveform peaks computed on the client (Web Audio `decodeAudioData`, AVFoundation on iOS) and stored as a small JSON/binary derivative of the media | web, ios, backend (storage of a client-provided derivative) | media library, V2-style endpoint | yes, with V2 |
| A3 | WAV metadata (duration, sample rate, channels) on the server with Python's standard `wave` module: no new dependency, no compressed codec involved | backend | jobs queue (`media.thumbnail` pattern) | yes |
| A4 | Editor skeleton: waveform view, trim handles, gain/fade controls writing A1 operations; playback by the platform | web, ios | A1, A2 | after A1 |
| A5 | Effects (EQ, compressor, noise reduction) | — | needs an owner decision | no |

Owner decisions needed: effects rendered on the client only (Web Audio / AVAudioEngine,
OS-provided) or also on the server (would need a library: license to check first);
FLAC/OGG on the server (decoders are separate libraries with their own licenses, not
reviewed yet); AAC stays client-only per the decision above.

## AI Generation Studio (image/video generation, AI Creative Director)

| # | Work item | Track | Depends on | Start now? |
|---|-----------|-------|------------|------------|
| G1 | Generation request/record model and API (prompt, parameters, inputs as media ids, status, result media id), executed by a job type with **no engine registered**: the API answers "no generation engine configured" instead of any output | backend | jobs queue, media library | yes |
| G2 | Engine interface: one replaceable adapter per engine, selected by server configuration (like `get_storage` in backend/app/services/storage.py), absent by default | backend | G1 | yes |
| G3 | Machine-readable tool catalog for the Creative Director: JSON Schemas of the registered operations (photo.* now, video/audio later), so a planner can only propose valid operations | backend, web | operations_photo.py (parameters are not OpenAPI components today, see changes/backend-projects-photo.md) | yes |
| G4 | UI shells: prompt form, history list, "not available on this server" state | web, ios | G1 | after G1 |
| G5 | First real engine | — | needs an owner decision | no |

Owner decisions needed: whether to run local open-weight models at all; for each
candidate model, its exact license (several open-weight image/video models restrict
commercial use or require attribution; each must be read before use, none is assumed
here), the hardware it needs (GPU memory, which the current deployment does not
document) and who pays for that hardware; data retention of prompts and outputs;
Identity Lock / consent rules for faces before any face-related generation.

## What can run in parallel now

* V1, A1 (backend, operations contracts) are independent of each other and of clients.
* V2/A2 share one backend change (client-provided thumbnail or derivative); agree its
  shape once, then iOS and web implement extraction independently.
* V3 and A3 are small backend/client items with no new dependency.
* G1, G2, G3 need no model and no license decision; they must never return fabricated
  results (no placeholder images, no simulated progress).

## Not to start before a decision

V5 export, A5 effects, G5 engines, any FFmpeg/libheif integration (see the two research
notes), and any server processing of H.264/HEVC/AAC/HEIC.
