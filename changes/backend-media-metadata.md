# backend-media: client-reported metadata (V3) and WAV metadata (A3)

Branch: claude/backend-media-metadata (from claude/integration-1d)
Work items: V3 and A3 of docs/research/studios-first-work.md. No migration, no new dependency.

## Changes
- PATCH /api/v1/media/{media_id}/metadata (routes/media.py, services/media.py
  `report_metadata`): the owner's client reports what it read while decoding the file on
  the device (the server never decodes H.264, HEVC, AAC or HEIC; originals are kept).
  Body `MediaMetadataUpdate`: duration_ms (1 ms to 24 h), width and height (1 to 65535 each,
  sent together, at most 100 million pixels, the server's own image limit). Omitted or null
  fields are unchanged. Optional If-Match (409 version_conflict, as for DELETE); a change
  bumps the version, identical values change nothing. Per-user rate limit `media_metadata`
  (WRITE_LIMIT, 120/min). Errors: 404 not_found (another user's media), 409 media_not_ready
  (status not processing/ready), 422 validation_error (ranges, unknown fields),
  422 invalid_metadata (empty body, width without height, too many pixels),
  422 metadata_not_applicable (with fields: duration for images, dimensions for audio),
  409 metadata_measured_by_server (with fields: width/height of JPEG, PNG, WebP and TIFF
  images, the duration of a WAV file the server measured).
- Media gains `metadata_source`: "server" | "client" | null, derived without a column:
  Pillow images are server-measured; a WAV duration is the server's when its latest
  succeeded media.thumbnail job result holds duration_ms (services/jobs.py
  `latest_results`, one batched query for the WAV media of a page); anything else set is
  the client's.
- WAV metadata on the server (services/previews.py): in the existing media.thumbnail job,
  audio/wav and audio/x-wav get their header parsed with the standard `wave` module from
  the first 1 MiB of the file only (no sample decoded). The declared frame count is capped
  by the bytes present (truncated or streamed 0xFFFFFFFF headers). The job result adds
  duration_ms, sample_rate, channels, sample_width. An unreadable header (compressed WAV,
  header beyond 1 MiB, missing file) is logged and leaves the duration null: the media is
  still ready and the job result stays {"thumbnail": "unsupported_type"}. A server
  measurement replaces a duration the client reported while the media was processing.
  Other audio formats are never read. Preview status/reason are unchanged.
- contracts/openapi.json and src/types/api.generated.ts regenerated.

## Tests
- tests/test_media_metadata.py (new), tests/test_previews.py (WAV header unit test),
  tests/test_media_rate_limits.py (route count 13 -> 14).

## Limits
- Sample rate and channels are only in the job result (no Media column; a migration would
  be needed to expose them on Media).
- Client values are range-checked only; they cannot be verified by the server.
- The worker's version bump uses the version it loaded: a client PATCH during the same
  job can end with the same version number for two states (pre-existing behaviour for
  every media write racing the job).
