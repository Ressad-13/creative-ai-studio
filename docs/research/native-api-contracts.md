# What the native iOS app needs from the API (proposals for the coordinator)

Status: proposals, 2026-12-07, from building the Swift client
(ios/CreativeAIStudioAPI) and the app structure (ios/CreativeAIStudio) against
contracts/openapi.json (API 0.1.0). Nothing here changes the backend; each item is a
request for the coordinator and the backend tracks. Items marked **(found)** were
observed while generating or testing the Swift client; the others are needs of the
iOS application.

Apple documentation read on 2026-12-07 (developer.apple.com JSON API):
URLSessionConfiguration.background(withIdentifier:), URLSession.uploadTask(with:fromFile:),
kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, AVAssetImageGenerator, ImageIO, and
"About your developer account" (https://developer.apple.com/help/account/basics/about-your-developer-account).

## A. Contract generation

1. **(found) Optional values disappear in Swift.** FastAPI/pydantic publish optional
   fields as `anyOf: [X, {"type": "null"}]`. swift-openapi-generator 1.14.4 refuses the
   `null` schema ("Schema "null" is not supported") and drops the whole property:
   without a workaround the generated `ProjectPage` has no `next_cursor`, `Project` no
   `deleted_at`, `Media` no `project_id`/`width`/`height`/`duration_ms`, `UploadStatus`
   no `upload`, `ErrorBody` no `details`, and the `cursor`/`If-Match` parameters are
   missing. Workaround in ios/: `Scripts/derive_openapi.py` rewrites only that pattern
   (OpenAPI 3.1 `type: [X, "null"]`, or drops the null branch of a `$ref`) into
   `Sources/CreativeAIStudioAPI/openapi.json`, with the source hash checked by a test.
   **Request**: emit `type: [X, "null"]` directly from the exporter
   (app/core/openapi.py post-processing) so that contracts/openapi.json works as is for
   Swift; openapi-typescript accepts both forms. The derive step then becomes a copy.
2. **(found) Operation IDs.** FastAPI's default IDs give Swift methods such as
   `signInApiV1AuthSessionsPost` and `getMeApiV1AccountsMeGet`. **Request**: set
   `generate_unique_id_function` (e.g. `route.name`, or explicit `operation_id=`) so
   that IDs are short and stable (`sign_in`, `get_me`, `list_projects`). The Swift
   middleware keys its list of public operations on these IDs (a test compares it with
   the operations without `security`), so changing them is a breaking change for the
   client: better now than after a release.
3. **(found) Dates.** Stored timestamps have microseconds (`2026-12-07T12:36:01.463957Z`),
   signed URL expiries have none (`2026-12-07T12:51:01Z`). The Swift runtime's default
   date transcoder accepts only one of the two; the client now accepts both. **Request**:
   document "RFC 3339, UTC, fractional seconds optional" in API_CONTRACTS.md section 4.
4. **Error codes in the contract.** Codes are only in prose. **Request**: publish the
   codes each operation can return (e.g. an `x-error-codes` extension or an enum on
   `ErrorBody.code`), so the Swift `APIErrorCode` list can be checked by a test like
   the operation list. Also document the extra fields already sent (`received_bytes`
   with offset_mismatch, `current_version` with version_conflict).

## B. Sessions, tokens and devices

5. **Device names (author_device).** `author_device` is free text set by each request.
   **Proposal**: `POST /api/v1/auth/sessions` (and sign-up) accept an optional
   `device_name` (<= 100 chars) stored on the auth session; operations default
   `author_device` to it; `GET /api/v1/auth/sessions` lists the user's sessions
   (id, device_name, created_at, last_used_at, current) and
   `DELETE /api/v1/auth/sessions/{id}` revokes one ("Signed-in devices" in Settings).
6. **Refresh token loss on mobile networks.** Refresh tokens are single use: if the
   response of `POST /auth/refresh` is lost (tunnel, app suspended), the old token is
   spent and the new one never arrives: the user is signed out. **Proposal**: a short
   grace period (e.g. 60 s) during which re-presenting the just-rotated refresh token
   returns the same new pair (or a reuse-detection that revokes only on reuse after the
   grace period). The Swift client already shares one refresh between concurrent 401s
   and never spends a refresh token twice.
7. **Token storage (client side, no API change).** The app stores the pair in the
   Keychain with `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` ("recommended for
   items that need to be accessed by background applications"; items "do not migrate
   to a new device"), so background uploads can refresh the session.

## C. Synchronization without push

8. Push notifications (APNs) need the paid Apple Developer Program; with a free Personal
   Team "provisioning profiles ... expire 7 days from issuance" (Apple, about your
   developer account). Budget 0 means **polling** while the app is in the foreground.
   **Proposals** to keep polling cheap:
   * `ETag` on GET /projects/{id}, GET /media/{id} and list pages, honoring
     `If-None-Match` with 304 (the version already exists, it can be the ETag);
   * `updated_after=<RFC 3339>` (or a change cursor) on GET /projects and GET /media,
     including trashed and deleted items as tombstones, so a client fetches only changes;
   * a `poll_after_seconds` hint (or `Retry-After`) on job and processing responses.
9. **Offline creation with client IDs.** API_CONTRACTS.md section 4 says clients may
   propose a UUID for offline creation, but `ProjectCreate` and `MediaCreate` have
   `additionalProperties: false` and no `id`. **Proposal**: optional client `id`
   (idempotent: re-sending the same id and body returns the existing resource), like
   `client_operation_id` for operations; or an `Idempotency-Key` header on POST.

## D. Uploads from the iPhone

10. **Background URLSession.** A background session "hands control of the transfers
    over to the system"; transfers continue when the app is suspended, but uploads must
    come from a file (`uploadTask(with:fromFile:)`), and "if the user terminates the app
    from the multitasking screen, the system cancels all of the session's background
    transfers". The current design fits: one PUT per chunk to a signed URL without
    bearer token, Content-Range, resume from `received_bytes`. **Requests**:
    * signed upload URLs currently expire after 15 minutes (sample: created 12:36:01,
      expires_at 12:51:01); background tasks can start much later. Either a longer TTL
      for upload targets (e.g. 24 h, the URL only allows appending to that one pending
      media) or keep the current TTL and rely on `upload-status` (the client already
      refreshes an expired target on `invalid_signature`);
    * state in the API contract that every chunk except the last must be exactly
      `chunk_size` bytes (S3 multipart compatibility, see s3-self-hosted.md);
    * make `POST /media/{id}/complete` idempotent (a second call returns the same job),
      because a background relaunch may not know whether its last call arrived.
11. **Client-supplied previews.** To avoid server-side HEVC/H.264/AAC decoding
    (heic-licensing.md, ffmpeg-licensing.md), **proposal**: the client may upload a
    thumbnail (JPEG/WebP, <= 512 px, <= 1 MiB) for its media, e.g. an optional
    `thumbnail` object in `MediaCreate` returning a second signed target, or
    `PUT /media/{id}/thumbnail/content` (signed); the server validates it with Pillow
    (type, dimensions, decompression bomb limit) and marks `thumbnail_available`. Also
    accept client `width`, `height`, `duration_ms` as hints (AVFoundation/ImageIO
    values) until the server can measure them.
12. **Thumbnails in lists.** Each grid cell currently needs `GET /media/{id}/thumbnail`
    to obtain a signed URL (N+1 requests). **Proposal**: include `thumbnail_url` and
    `thumbnail_expires_at` (signed, short TTL) in `Media` when `thumbnail_available`.

## E. App Store points to keep in mind (no change needed now)

13. Account deletion inside the app is an App Store requirement (App Review Guidelines
    5.1.1(v); not re-read in this session); it exists
    (`POST /api/v1/accounts/me/deletion`) and is wired later in Settings.
14. Apple's App Transport Security requires HTTPS by default (not re-read in this
    session) for the production server (the app
    accepts plain http only for local development addresses).
15. If third-party sign-in providers are added later, Sign in with Apple becomes
    relevant (DEC-014 open point 3).
