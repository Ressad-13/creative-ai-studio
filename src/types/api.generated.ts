/**
 * GENERATED FILE: do not edit.
 * Source: contracts/openapi.json (exported from the FastAPI backend).
 * Regenerate with `npm run api:types` (API_CONTRACTS.md).
 */
export interface paths {
    "/api/v1/accounts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create an account (sign-up)
         * @description Creates an account with an email address and a password (10 to 128 characters) and sends a verification email. 409 with code email_taken when the address is used.
         */
        post: operations["create_account_api_v1_accounts_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/accounts/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The signed-in account
         * @description Returns the account; the ETag header carries its version.
         */
        get: operations["get_me_api_v1_accounts_me_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Update the profile
         * @description Changes the display name and increments the version. With If-Match: <version>, answers 409 (code version_conflict) when the account changed in between.
         */
        patch: operations["update_me_api_v1_accounts_me_patch"];
        trace?: never;
    };
    "/api/v1/accounts/me/password": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Change the password
         * @description Checks the current password (401, code invalid_credentials), sets the new one and signs out every other session; the current session stays signed in.
         */
        post: operations["change_password_api_v1_accounts_me_password_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/accounts/me/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Delete the account and all its data
         * @description After checking the password (401, code invalid_credentials), deletes the account, its sessions and every resource it owns. This cannot be undone.
         */
        post: operations["delete_me_api_v1_accounts_me_deletion_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/accounts/me/verification-email": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Send the verification email again
         * @description Sends a new verification link (the previous one stops working). Does nothing when the address is already verified.
         */
        post: operations["resend_verification_email_api_v1_accounts_me_verification_email_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/accounts/email-verification": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Confirm the email address (verification or email change)
         * @description Consumes the token of a verification email or of an email-change email (both valid 24 hours, single use). An email-change token switches the account to the new address, marks it verified, cancels pending verification and password-reset links and notifies the previous address. 400 with code invalid_token when the token is unknown, used or expired; 409 with code email_taken when another account took the new address in the meantime. No authentication needed.
         */
        post: operations["confirm_email_api_v1_accounts_email_verification_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/accounts/me/email-change": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Ask to change the email address
         * @description Checks the current password (401, code invalid_credentials; 429 with code too_many_attempts after repeated failures), then sends a confirmation link (valid 24 hours, single use) to the new address; the address changes only once the link is confirmed with POST /api/v1/accounts/email-verification. A new request replaces the previous link. The answer is the same whether or not another account uses the new address (that address then gets a notice without link). 422 with code email_unchanged for the current address. At most 5 requests per hour per account (429, code too_many_requests).
         */
        post: operations["request_email_change_api_v1_accounts_me_email_change_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/accounts/me/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Export my data (data protection)
         * @description Returns the account's own data as one JSON document: the account, its sessions (never their tokens), projects with their versions, media metadata and generation requests. No file contents and no storage locations: media files are downloaded from the media endpoints. Served as an attachment. At most 5 exports per hour per account (429, code too_many_requests).
         */
        get: operations["export_me_api_v1_accounts_me_export_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Whether the assistant is configured, and its agents */
        get: operations["get_status_api_v1_assistant_status_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/conversations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** My conversations, most recent first (kept when the assistant is off) */
        get: operations["list_conversations_api_v1_assistant_conversations_get"];
        put?: never;
        /**
         * Start a conversation with an agent
         * @description 503 assistant_unavailable when no text provider is configured (the default).
         */
        post: operations["create_conversation_api_v1_assistant_conversations_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/conversations/{conversation_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** A conversation and its messages */
        get: operations["get_conversation_api_v1_assistant_conversations__conversation_id__get"];
        put?: never;
        post?: never;
        /** Delete a conversation and its messages */
        delete: operations["delete_conversation_api_v1_assistant_conversations__conversation_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/conversations/{conversation_id}/messages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Send a message and get the agent's reply
         * @description The reply comes from the server's text providers (ordered fallback). Proposed actions are listed on the reply and run only when confirmed. 503 assistant_unavailable without a text provider; 502 assistant_provider_failed when every provider failed (nothing stored); 429 assistant_quota_exceeded.
         */
        post: operations["send_message_api_v1_assistant_conversations__conversation_id__messages_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/conversations/{conversation_id}/actions/{action_id}/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Confirm a proposed action: it runs now
         * @description Runs the action with the regular services and returns the message with the action done (result) or failed (error, for example generation_engine_unavailable). 409 action_already_decided.
         */
        post: operations["confirm_action_api_v1_assistant_conversations__conversation_id__actions__action_id__confirm_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/conversations/{conversation_id}/actions/{action_id}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Reject a proposed action */
        post: operations["reject_action_api_v1_assistant_conversations__conversation_id__actions__action_id__reject_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * My active sessions
         * @description Lists the signed-in devices of the account (sessions neither signed out nor expired), the current one first. Tokens are never returned.
         */
        get: operations["list_sessions_api_v1_auth_sessions_get"];
        put?: never;
        /**
         * Sign in
         * @description Exchanges an email and a password for an access token and a refresh token. 401 (code invalid_credentials) for an unknown email or a wrong password alike. 429 per client IP, and with code too_many_attempts after 10 attempts in 15 minutes for the same email address.
         */
        post: operations["sign_in_api_v1_auth_sessions_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Renew the tokens
         * @description Exchanges a refresh token for a new token pair. A refresh token works once: 401 (code invalid_refresh_token) when it is unknown, expired, revoked or already used.
         */
        post: operations["refresh_api_v1_auth_refresh_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sessions/current": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Sign out
         * @description Revokes the current session: its access and refresh tokens stop working.
         */
        delete: operations["sign_out_api_v1_auth_sessions_current_delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sessions/others": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Sign out everywhere else
         * @description Revokes every session of the account except the current one; answers how many were signed out.
         */
        delete: operations["sign_out_others_api_v1_auth_sessions_others_delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sessions/{session_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Sign out one session
         * @description Revokes one of the account's sessions (it may be the current one). 404 with code session_not_found for an unknown id, a session already ended or one of another account.
         */
        delete: operations["revoke_one_session_api_v1_auth_sessions__session_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/password-reset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Ask for a password reset link
         * @description Always answers 202, whether or not an account uses this address; when one does, a reset link (valid 1 hour, single use) is sent to it.
         */
        post: operations["request_password_reset_api_v1_auth_password_reset_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/password-reset/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Set a new password with a reset link
         * @description Consumes the reset token, sets the new password and signs out every session. 400 (code invalid_token) when the token is unknown, used or expired.
         */
        post: operations["confirm_password_reset_api_v1_auth_password_reset_confirm_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/generations/engines": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Which generation kinds this server can produce
         * @description available_kinds is empty when no generation engine is configured (the default): clients show that generation is not available on this server.
         */
        get: operations["list_engines_api_v1_generations_engines_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/generations/providers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Every known provider, its capabilities and state, and my quota
         * @description Lists the adapters this server knows (local ComfyUI, local AUTOMATIC1111, local Ollama, OpenAI-compatible) with their status. All are not_configured by default: each is enabled only by server environment variables (setup). Configured ones are probed (cached 30 s). Nothing is simulated.
         */
        get: operations["list_providers_api_v1_generations_providers_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/generations/batch": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Request several variations of one generation
         * @description Creates count generations (1 to 4) sharing a batch_id, each with its own job and seed. Same checks as POST /api/v1/generations; the whole batch counts against the quota (429 generation_quota_exceeded) and nothing is stored when it is refused.
         */
        post: operations["create_generation_batch_api_v1_generations_batch_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/generations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List my generations, newest first
         * @description Optional filters, combinable with each other and with the cursor.
         */
        get: operations["list_generations_api_v1_generations_get"];
        put?: never;
        /**
         * Request an image or video generation
         * @description Without a generation engine on this server (the default, see GET /api/v1/generations/engines), answers 503 generation_engine_unavailable and stores nothing; the same when the engine cannot produce the requested kind. Otherwise the request is stored and a job is queued (job_id): status and progress are those of the job, progress is only what the engine reports, and on success result_media_id is a new media in the caller's library (processing, then ready like an uploaded file). Inputs must be the caller's own ready media (404 media_not_found, 409 media_not_ready, 422 input_media_unsupported); project_id must be one of the caller's projects (404 project_not_found). Each user has a quota of requests per 24 hours (429 generation_quota_exceeded).
         */
        post: operations["create_generation_api_v1_generations_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/generations/{generation_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get a generation (status, progress, result or error) */
        get: operations["get_generation_api_v1_generations__generation_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/generations/{generation_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Cancel a queued or running generation
         * @description A queued generation is cancelled at once; a running one stops at the engine's next progress checkpoint. A finished one answers 409 generation_not_cancellable.
         */
        post: operations["cancel_generation_api_v1_generations__generation_id__cancel_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/generation-presets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List my generation presets, by name */
        get: operations["list_presets_api_v1_generation_presets_get"];
        put?: never;
        /**
         * Save a prompt and its parameters as a preset
         * @description 409 preset_name_taken when the name is used; 409 preset_limit_reached.
         */
        post: operations["create_preset_api_v1_generation_presets_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/generation-presets/{preset_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete a preset */
        delete: operations["delete_preset_api_v1_generation_presets__preset_id__delete"];
        options?: never;
        head?: never;
        /** Rename a preset or change its prompt or parameters */
        patch: operations["update_preset_api_v1_generation_presets__preset_id__patch"];
        trace?: never;
    };
    "/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Service health (dashboard)
         * @description Reports whether the API is running, with the result of real connectivity checks against PostgreSQL and Redis. Checks are cached for HEALTH_CACHE_TTL_SECONDS and concurrent requests share a single check, so this endpoint opens at most one connection per dependency per cache window. Always returns 200 while the API process is up; "status" is "degraded" when a dependency is unavailable.
         */
        get: operations["health_health_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/health/live": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Liveness
         * @description The API process is up. Touches no dependency (used by the Docker healthcheck).
         */
        get: operations["live_health_live_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/health/ready": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Readiness
         * @description 200 when PostgreSQL and Redis answer, otherwise 503. Uses the same cached, single-flight checks as /health and returns only their status (no latency, version or environment).
         */
        get: operations["ready_health_ready_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/jobs/{job_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get a job (status, progress, result or error) */
        get: operations["get_job_api_v1_jobs__job_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/jobs/{job_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Cancel a queued or running job
         * @description A queued job is cancelled at once; a running job stops at its next progress checkpoint. A finished job answers 409 job_not_cancellable.
         */
        post: operations["cancel_job_api_v1_jobs__job_id__cancel_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/media": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List my media, newest first by default
         * @description Optional filters, combinable with each other and with the cursor: project_id, status (for example status=pending_upload to resume uploads after a reload), q (filename contains, case-insensitive; % and _ are taken literally) and kind (image, video or audio, from content_type). sort orders the page: created_desc (default, newest first), created_asc, name_asc, name_desc (case-insensitive), size_desc, size_asc; ties are ordered by id. next_cursor encodes the sort and its key: send it back with the same sort and filters (422 cursor_sort_mismatch for a cursor of another sort, 422 invalid_cursor for a malformed one).
         */
        get: operations["list_media_api_v1_media_get"];
        put?: never;
        /** Declare a media file and get its signed upload URL */
        post: operations["create_media_api_v1_media_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/media/{media_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get a media */
        get: operations["get_media_api_v1_media__media_id__get"];
        put?: never;
        post?: never;
        /** Delete a media, its stored file and its thumbnail */
        delete: operations["delete_media_api_v1_media__media_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/media/{media_id}/metadata": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Report the duration and dimensions read by the client
         * @description Owner only. The client reports what it read while decoding the file on the device (the server never decodes H.264, HEVC, AAC or HEIC): duration_ms for video and audio, width and height (together) for video and HEIC/HEIF images. Omitted or null fields are unchanged. Only ranges are checked: 1 ms to 24 hours, 1 to 65535 pixels per side and at most 100 million pixels (422 validation_error or invalid_metadata). 422 metadata_not_applicable for a field meaningless for the type (with fields); 409 metadata_measured_by_server for a value the server measures itself (width and height of JPEG, PNG, WebP and TIFF images, the duration of a WAV file read by the server), never overwritten; 409 media_not_ready before the upload is complete; 409 version_conflict when If-Match is outdated. A change increments the version and sets metadata_source to client.
         */
        patch: operations["report_metadata_api_v1_media__media_id__metadata_patch"];
        trace?: never;
    };
    "/api/v1/media/{media_id}/content": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Upload the file or one chunk of it (signed URL)
         * @description Signed URL from POST /api/v1/media or GET /api/v1/media/{id}/upload-status; no bearer token. Send the bytes as the body, with Content-Range: bytes <start>-<end>/<total> for a chunk (a whole file may omit it). <start> must equal received_bytes, otherwise 409 offset_mismatch with received_bytes; bytes beyond size_bytes answer 413 file_too_large, and a request body larger than the upload target's chunk_size answers 413 chunk_too_large (the bytes within chunk_size are kept).
         */
        put: operations["upload_content_api_v1_media__media_id__content_put"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/media/{media_id}/upload-status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Bytes received so far, to resume an interrupted upload
         * @description Owner only. While the media is pending_upload, also returns a fresh signed upload target, so a client can resume with the media id alone (for example after a page reload, from GET /api/v1/media?status=pending_upload).
         */
        get: operations["upload_status_api_v1_media__media_id__upload_status_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/media/{media_id}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Close the upload and start its verification and processing
         * @description Bounded: checks that every byte was received (409 upload_incomplete) and the file signature against the declared type (422 content_type_mismatch, with job_id; the file is deleted and the media marked failed). Then the media becomes processing and a job is queued (job_id): it verifies the SHA-256 checksum of the whole file, then makes the thumbnail. A checksum mismatch makes the job failed with error code checksum_mismatch, the media failed with the same error, and deletes the file.
         */
        post: operations["complete_upload_api_v1_media__media_id__complete_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/media/{media_id}/download": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Signed URL to download the original file */
        get: operations["download_link_api_v1_media__media_id__download_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/media/{media_id}/thumbnail": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Signed URL to the JPEG thumbnail
         * @description 404 thumbnail_not_ready until a thumbnail exists (never for video or audio yet).
         */
        get: operations["thumbnail_link_api_v1_media__media_id__thumbnail_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/media/{media_id}/file": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The original file (signed URL, Range supported) */
        get: operations["media_file_api_v1_media__media_id__file_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/media/{media_id}/thumbnail/file": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The JPEG thumbnail (signed URL) */
        get: operations["thumbnail_file_api_v1_media__media_id__thumbnail_file_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/operation-types": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the registered operation types
         * @description Machine-readable catalog of the operation types POST .../operations validates (photo.*, video.*, audio.*): namespace, name, description and the JSON Schema of the parameters, generated from the server's models, with the state endpoint of each namespace. Types of other namespaces are accepted as free JSON objects and are not listed. Versioned by catalog_version.
         */
        get: operations["get_operation_catalog_api_v1_projects_operation_types_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List projects
         * @description Most recently updated first, then by id. Projects in the trash are hidden unless include_deleted (all) or only_deleted (the trash) is set.
         */
        get: operations["list_projects_api_v1_projects_get"];
        put?: never;
        /** Create a project */
        post: operations["create_project_api_v1_projects_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{project_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get a project */
        get: operations["get_project_api_v1_projects__project_id__get"];
        put?: never;
        post?: never;
        /**
         * Move a project to the trash, or delete it permanently
         * @description Without permanent: moves the project to the trash (idempotent). With permanent=true: deletes a project already in the trash with its operations and versions (409 project_not_in_trash otherwise).
         */
        delete: operations["delete_project_api_v1_projects__project_id__delete"];
        options?: never;
        head?: never;
        /**
         * Rename a project
         * @description 409 version_conflict when If-Match is outdated; 409 project_in_trash.
         */
        patch: operations["update_project_api_v1_projects__project_id__patch"];
        trace?: never;
    };
    "/api/v1/projects/{project_id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Restore a project from the trash */
        post: operations["restore_project_api_v1_projects__project_id__restore_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{project_id}/duplicate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Duplicate a project with its history and versions */
        post: operations["duplicate_project_api_v1_projects__project_id__duplicate_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{project_id}/operations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List operations
         * @description Operations with a sequence above after_sequence, in sequence order.
         */
        get: operations["list_operations_api_v1_projects__project_id__operations_get"];
        put?: never;
        /**
         * Append an operation
         * @description base_sequence must equal the project's head_sequence, otherwise 409 sequence_conflict with the current head_sequence in the error body. Re-sending a client_operation_id returns the stored operation with 200. Registered photo.*, video.* and audio.* types (GET /api/v1/projects/operation-types) have validated parameters, stored normalized: 422 invalid_operation_parameters (with details), unknown_operation_type for another type of these namespaces, media_not_found, media_not_an_image, media_not_a_video, media_not_audio or media_not_ready for a referenced media, time_outside_media when a known media duration does not contain a time point, clip_not_found, clip_already_exists, time_outside_clip, too_many_clips, region_not_found, too_many_regions. Other namespaces accept any JSON object.
         */
        post: operations["append_operation_api_v1_projects__project_id__operations_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{project_id}/operations/undo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Undo the last operation
         * @description Appends a "history.revert" operation whose to_sequence is the state before the most recent effective edit; repeated undos walk further back. History is never rewritten. 409 nothing_to_undo when no effective edit remains.
         */
        post: operations["undo_operation_api_v1_projects__project_id__operations_undo_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{project_id}/operations/redo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Redo the last undone edit
         * @description Appends a "history.revert" operation back to the most recently undone state. Possible only while no new edit (or version restore) followed the undos, otherwise 409 nothing_to_redo.
         */
        post: operations["redo_operation_api_v1_projects__project_id__operations_redo_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{project_id}/versions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List named versions
         * @description Newest first, then by id.
         */
        get: operations["list_versions_api_v1_projects__project_id__versions_get"];
        put?: never;
        /** Create a named version at the current head */
        post: operations["create_version_api_v1_projects__project_id__versions_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{project_id}/versions/{version_id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Restore a named version
         * @description Appends a "history.revert" operation with {"to_sequence": version.sequence, "version_id": version.id}. A restore always clears redo, even when it lands on the state an undo would reach; undo then continues from the restored state.
         */
        post: operations["restore_version_api_v1_projects__project_id__versions__version_id__restore_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{project_id}/versions/{version_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Delete a named version
         * @description The operations are kept: only the name pointing into the history goes.
         */
        delete: operations["delete_version_api_v1_projects__project_id__versions__version_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{project_id}/photo-state": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the photo edit state
         * @description The non-destructive photo edit state at the head: the log replayed with undo, redo and version restore applied (only effective edits count). Photo operations carry absolute values; the last one written wins for each field. 409 not_a_photo_project for projects of another kind. Contract version: schema_version.
         */
        get: operations["get_photo_state_api_v1_projects__project_id__photo_state_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{project_id}/video-state": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the video timeline state
         * @description The timeline at the head: the log replayed with undo, redo and version restore applied (only effective edits count). Clips are named by client-generated clip ids; video operations carry absolute values. Times in milliseconds; the server never decodes media, so a clip whose out point is null (the end of a media of unknown duration) has a null duration. 409 not_a_video_project unless the project kind is video or mixed. Contract version: schema_version.
         */
        get: operations["get_video_state_api_v1_projects__project_id__video_state_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{project_id}/audio-state": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the audio edit state
         * @description The audio edit state at the head (source, gain, fades, trim, regions): the log replayed with undo, redo and version restore applied. Audio operations carry absolute values; the last one written wins for each field. Times in milliseconds of the source. 409 not_an_audio_project unless the project kind is audio or mixed. Contract version: schema_version.
         */
        get: operations["get_audio_state_api_v1_projects__project_id__audio_state_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/workflows/node-types": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The node types a workflow can use, with their ports and parameters
         * @description available is false for the AI generation node while no generation engine is configured on this server (the default): a graph using it cannot run.
         */
        get: operations["list_node_types_api_v1_workflows_node_types_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/workflows/runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** My recent runs, newest first (all workflows) */
        get: operations["list_all_runs_api_v1_workflows_runs_get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/workflows/runs/{run_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** A run: status, state of each node, journal */
        get: operations["get_run_api_v1_workflows_runs__run_id__get"];
        put?: never;
        post?: never;
        /** Delete a finished run (its saved images stay in the library) */
        delete: operations["delete_run_api_v1_workflows_runs__run_id__delete"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/workflows/runs/{run_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Cancel a queued or running run
         * @description A queued run is cancelled at once; a running one stops before its next node (or at the engine's next checkpoint). Images already saved stay in the library. A finished run answers 409 run_not_cancellable.
         */
        post: operations["cancel_run_api_v1_workflows_runs__run_id__cancel_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/workflows/runs/{run_id}/resume": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Resume a failed or cancelled run from the node that did not succeed
         * @description Nodes that succeeded keep their result (images already saved are not saved again); the others run again in a new job (attempt + 1). The run's own graph snapshot is used, not later edits of the workflow.
         */
        post: operations["resume_run_api_v1_workflows_runs__run_id__resume_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/workflows": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** My workflows, most recently changed first */
        get: operations["list_workflows_api_v1_workflows_get"];
        put?: never;
        /** Create a workflow (saved even if its graph is not valid yet) */
        post: operations["create_workflow_api_v1_workflows_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/workflows/{workflow_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** A workflow with its validation report */
        get: operations["get_workflow_api_v1_workflows__workflow_id__get"];
        put?: never;
        post?: never;
        /** Delete a workflow and its runs (saved images stay in the library) */
        delete: operations["delete_workflow_api_v1_workflows__workflow_id__delete"];
        options?: never;
        head?: never;
        /**
         * Change a workflow (only the given fields)
         * @description Give the version you read: if the workflow changed meanwhile, the answer is 409 version_conflict and nothing changes. Runs already created keep their graph.
         */
        patch: operations["update_workflow_api_v1_workflows__workflow_id__patch"];
        trace?: never;
    };
    "/api/v1/workflows/{workflow_id}/runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Runs of a workflow, newest first */
        get: operations["list_workflow_runs_api_v1_workflows__workflow_id__runs_get"];
        put?: never;
        /**
         * Run a workflow
         * @description Refused with 422 workflow_invalid (details in issues) while the graph has an error, and 422 run_input_required when an “Image from library” node has no image and no input_media_id is given. Images must be the caller's own ready JPEG, PNG, WebP or TIFF media (404 media_not_found, 409 media_not_ready, 422 unsupported_input). The run is executed by the job queue: poll GET /runs/{run_id}.
         */
        post: operations["start_run_api_v1_workflows__workflow_id__runs_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /** AccountCreate */
        AccountCreate: {
            /** Email */
            email: string;
            /**
             * Password
             * @description 10 to 128 characters.
             */
            password: string;
            /**
             * Display Name
             * @default
             */
            display_name?: string;
        };
        /** AccountDeletion */
        AccountDeletion: {
            /** Password */
            password: string;
        };
        /** AccountExport */
        AccountExport: {
            /**
             * Format
             * @default creative-ai-studio.account-export
             * @constant
             */
            format: "creative-ai-studio.account-export";
            /**
             * Format Version
             * @default 1
             */
            format_version: number;
            /**
             * Exported At
             * Format: date-time
             */
            exported_at: string;
            account: components["schemas"]["ExportedAccount"];
            /** Sessions */
            sessions: components["schemas"]["ExportedSession"][];
            /** Projects */
            projects: components["schemas"]["ExportedProject"][];
            /** Media */
            media: components["schemas"]["ExportedMedia"][];
            /** Generations */
            generations: components["schemas"]["ExportedGeneration"][];
        };
        /** AccountResponse */
        AccountResponse: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Email */
            email: string;
            /** Display Name */
            display_name: string;
            /** Email Verified */
            email_verified: boolean;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Version */
            version: number;
        };
        /** AccountUpdate */
        AccountUpdate: {
            /** Display Name */
            display_name?: string | null;
        };
        /** AssistantAction */
        AssistantAction: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Tool */
            tool: string;
            /** Arguments */
            arguments: {
                [key: string]: unknown;
            };
            /** Summary */
            summary: string;
            /**
             * Status
             * @description proposed: waiting for the user's decision; done (result set), failed (error set), rejected, or invalid (the model proposed values that were refused).
             * @enum {string}
             */
            status: "proposed" | "done" | "rejected" | "failed" | "invalid";
            /** Result */
            result: {
                [key: string]: unknown;
            } | null;
            /** Error */
            error: string | null;
        };
        /** AssistantAgent */
        AssistantAgent: {
            /**
             * Id
             * @enum {string}
             */
            id: "director" | "photo" | "video" | "audio" | "generation";
            /** Name */
            name: string;
            /** Description */
            description: string;
            /** Tools */
            tools: components["schemas"]["AssistantTool"][];
        };
        /** AssistantMessage */
        AssistantMessage: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Role
             * @enum {string}
             */
            role: "user" | "assistant";
            /** Content */
            content: string;
            /**
             * Provider
             * @description Provider that wrote an assistant message.
             */
            provider: string | null;
            /** Actions */
            actions: components["schemas"]["AssistantAction"][];
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
        };
        /** AssistantStatus */
        AssistantStatus: {
            /**
             * Configured
             * @description False by default: no text (LLM) provider is enabled on this server.
             */
            configured: boolean;
            /**
             * Providers
             * @description Text providers in trial order, if configured.
             */
            providers: string[];
            /** Message */
            message: string;
            /** Agents */
            agents: components["schemas"]["AssistantAgent"][];
            /**
             * Setup
             * @description Server environment variables that enable a local LLM.
             */
            setup: string[];
        };
        /** AssistantTool */
        AssistantTool: {
            /** Name */
            name: string;
            /** Description */
            description: string;
        };
        /** AudioClipState */
        AudioClipState: {
            /**
             * Clip Id
             * Format: uuid
             */
            clip_id: string;
            /**
             * Track Id
             * Format: uuid
             */
            track_id: string;
            /**
             * Media Id
             * Format: uuid
             * @description It may have been deleted from the library since.
             */
            media_id: string;
            /**
             * Start Ms
             * @description Position on the timeline.
             */
            start_ms: number;
            /**
             * In Ms
             * @description Start of the range in the media.
             */
            in_ms: number;
            /**
             * Out Ms
             * @description End of the range in the media.
             */
            out_ms: number;
            /**
             * Gain Db
             * @default 0
             */
            gain_db: number;
            /**
             * Fade In Ms
             * @default 0
             */
            fade_in_ms: number;
            /**
             * Fade Out Ms
             * @default 0
             */
            fade_out_ms: number;
        };
        /** AudioCompressorState */
        AudioCompressorState: {
            /** Threshold Db */
            threshold_db: number;
            /** Ratio */
            ratio: number;
            /** Attack Ms */
            attack_ms: number;
            /** Release Ms */
            release_ms: number;
            /**
             * Knee Db
             * @default 6
             */
            knee_db: number;
            /**
             * Makeup Db
             * @default 0
             */
            makeup_db: number;
        };
        /** AudioEqBandState */
        AudioEqBandState: {
            /**
             * Type
             * @enum {string}
             */
            type: "highpass" | "lowshelf" | "peaking" | "highshelf" | "lowpass";
            /** Frequency Hz */
            frequency_hz: number;
            /**
             * Gain Db
             * @default 0
             */
            gain_db: number;
            /**
             * Q
             * @default 0.71
             */
            q: number;
        };
        /** AudioFadeState */
        AudioFadeState: {
            /**
             * Fade In Ms
             * @default 0
             */
            fade_in_ms: number;
            /**
             * Fade Out Ms
             * @default 0
             */
            fade_out_ms: number;
        };
        /** AudioLimiterState */
        AudioLimiterState: {
            /** Ceiling Db */
            ceiling_db: number;
            /**
             * Release Ms
             * @default 100
             */
            release_ms: number;
        };
        /** AudioMasterState */
        AudioMasterState: {
            /**
             * Gain Db
             * @default 0
             */
            gain_db: number;
            limiter: components["schemas"]["AudioLimiterState"] | null;
        };
        /** AudioRegionState */
        AudioRegionState: {
            /**
             * Region Id
             * Format: uuid
             */
            region_id: string;
            /** Start Ms */
            start_ms: number;
            /** End Ms */
            end_ms: number;
            /** Label */
            label: string | null;
        };
        /** AudioReverbState */
        AudioReverbState: {
            /** Mix */
            mix: number;
            /** Decay S */
            decay_s: number;
            /**
             * Pre Delay Ms
             * @default 0
             */
            pre_delay_ms: number;
        };
        /** AudioState */
        AudioState: {
            /**
             * Schema Version
             * @description Version of this contract; incremented on incompatible changes.
             * @default 1
             */
            schema_version: number;
            /**
             * Project Id
             * Format: uuid
             */
            project_id: string;
            /**
             * Head Sequence
             * @description The state is computed from the log up to here.
             */
            head_sequence: number;
            /**
             * Source Media Id
             * @description Media of the effective audio.source, or null. It may have been deleted from the library since.
             */
            source_media_id: string | null;
            /**
             * Gain Db
             * @default 0
             */
            gain_db: number;
            fade: components["schemas"]["AudioFadeState"];
            trim: components["schemas"]["AudioTrimState"];
            /**
             * Regions
             * @description Ordered by start_ms, then region_id.
             */
            regions: components["schemas"]["AudioRegionState"][];
            /**
             * Tracks
             * @description Multitrack mix: ordered by position, then track_id.
             */
            tracks: components["schemas"]["AudioTrackState"][];
            /**
             * Clips
             * @description Clips of the tracks, ordered by start_ms, then clip_id.
             */
            clips: components["schemas"]["AudioClipState"][];
            master: components["schemas"]["AudioMasterState"];
            /**
             * Applied Sequences
             * @description Sequences of the effective audio operations, in order.
             */
            applied_sequences: number[];
            /**
             * Ignored Sequences
             * @description Effective operations that are not registered audio operations, or that could not apply (unknown region, invalid stored parameters), in order.
             */
            ignored_sequences: number[];
        };
        /** AudioTrackEffectsState */
        AudioTrackEffectsState: {
            /** Eq */
            eq: components["schemas"]["AudioEqBandState"][];
            compressor: components["schemas"]["AudioCompressorState"] | null;
            reverb: components["schemas"]["AudioReverbState"] | null;
        };
        /** AudioTrackState */
        AudioTrackState: {
            /**
             * Track Id
             * Format: uuid
             */
            track_id: string;
            /** Name */
            name: string | null;
            /** Position */
            position: number;
            /** Gain Db */
            gain_db: number;
            /** Pan */
            pan: number;
            /** Muted */
            muted: boolean;
            /** Solo */
            solo: boolean;
            effects: components["schemas"]["AudioTrackEffectsState"];
        };
        /** AudioTrimState */
        AudioTrimState: {
            /**
             * In Ms
             * @default 0
             */
            in_ms: number;
            /**
             * Out Ms
             * @description Null = the end of the media.
             */
            out_ms: number | null;
        };
        /** Conversation */
        Conversation: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Title */
            title: string;
            /**
             * Agent
             * @enum {string}
             */
            agent: "director" | "photo" | "video" | "audio" | "generation";
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** ConversationCreate */
        ConversationCreate: {
            /**
             * Agent
             * @default director
             * @enum {string}
             */
            agent?: "director" | "photo" | "video" | "audio" | "generation";
            /** Title */
            title?: string | null;
        };
        /** ConversationDetail */
        ConversationDetail: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Title */
            title: string;
            /**
             * Agent
             * @enum {string}
             */
            agent: "director" | "photo" | "video" | "audio" | "generation";
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /** Messages */
            messages: components["schemas"]["AssistantMessage"][];
        };
        /** ConversationList */
        ConversationList: {
            /** Items */
            items: components["schemas"]["Conversation"][];
        };
        /** DependencyCheck */
        DependencyCheck: {
            /**
             * Status
             * @enum {string}
             */
            status: "ok" | "error" | "not_configured";
            /**
             * Latency Ms
             * @description Measured round-trip time of the check, when it was run.
             */
            latency_ms: number | null;
            /**
             * Detail
             * @description Short, non-sensitive explanation when the check is not ok.
             */
            detail: string | null;
        };
        /** EmailChangeRequest */
        EmailChangeRequest: {
            /** New Email */
            new_email: string;
            /** Current Password */
            current_password: string;
        };
        /** EmailChangeResponse */
        EmailChangeResponse: {
            /**
             * New Email
             * @description The requested address, normalized.
             */
            new_email: string;
            /**
             * Expires At
             * Format: date-time
             * @description The confirmation link stops working after this.
             */
            expires_at: string;
        };
        /** EmailVerification */
        EmailVerification: {
            /** Token */
            token: string;
        };
        /** ErrorBody */
        ErrorBody: {
            /**
             * Code
             * @description Stable snake_case error code, e.g. not_found.
             */
            code: string;
            /**
             * Message
             * @description Human-readable message, safe to display.
             */
            message: string;
            /**
             * Details
             * @description Validation errors (code validation_error).
             */
            details?: components["schemas"]["ErrorDetail"][] | null;
        } & {
            [key: string]: unknown;
        };
        /** ErrorDetail */
        ErrorDetail: {
            /** Location */
            location: (string | number)[];
            /** Message */
            message: string;
        };
        /** ErrorResponse */
        ErrorResponse: {
            error: components["schemas"]["ErrorBody"];
        };
        /** ExportedAccount */
        ExportedAccount: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Email */
            email: string;
            /** Display Name */
            display_name: string;
            /** Email Verified At */
            email_verified_at: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /** Version */
            version: number;
        };
        /** ExportedGeneration */
        ExportedGeneration: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Project Id */
            project_id: string | null;
            /** Kind */
            kind: string;
            /** Prompt */
            prompt: string;
            /** Parameters */
            parameters: {
                [key: string]: unknown;
            };
            /** Input Media Ids */
            input_media_ids: string[];
            /** Engine */
            engine: string;
            /**
             * Status
             * @description Status of the generation's job.
             */
            status: string | null;
            /** Result Media Id */
            result_media_id: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** ExportedMedia */
        ExportedMedia: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Project Id */
            project_id: string | null;
            /** Filename */
            filename: string;
            /** Content Type */
            content_type: string;
            /** Size Bytes */
            size_bytes: number;
            /** Checksum Sha256 */
            checksum_sha256: string;
            /** Status */
            status: string;
            /** Width */
            width: number | null;
            /** Height */
            height: number | null;
            /** Duration Ms */
            duration_ms: number | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** ExportedProject */
        ExportedProject: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Name */
            name: string;
            /** Kind */
            kind: string;
            /** Version */
            version: number;
            /** Head Sequence */
            head_sequence: number;
            /** Operation Count */
            operation_count: number;
            /** Versions */
            versions: components["schemas"]["ExportedProjectVersion"][];
            /** Deleted At */
            deleted_at: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** ExportedProjectVersion */
        ExportedProjectVersion: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Name */
            name: string;
            /** Sequence */
            sequence: number;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
        };
        /** ExportedSession */
        ExportedSession: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Device Label */
            device_label: string;
            /** User Agent */
            user_agent: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Last Used At
             * Format: date-time
             */
            last_used_at: string;
            /** Revoked At */
            revoked_at: string | null;
            /** Current */
            current: boolean;
        };
        /** Generation */
        Generation: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Kind
             * @enum {string}
             */
            kind: "image" | "video";
            /** Prompt */
            prompt: string;
            /**
             * Parameters
             * @description The validated parameters, as sent.
             */
            parameters: {
                [key: string]: unknown;
            };
            /** Input Media Ids */
            input_media_ids: string[];
            /** Project Id */
            project_id: string | null;
            /**
             * Engine
             * @description Engine that accepted the request.
             */
            engine: string;
            /**
             * Status
             * @description Status of its job.
             * @enum {string}
             */
            status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
            /**
             * Progress
             * @description Progress reported by the engine (never estimated).
             */
            progress: number;
            /**
             * Result Media Id
             * @description The produced media (in the caller's library) once succeeded.
             */
            result_media_id: string | null;
            error: components["schemas"]["GenerationError"] | null;
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
            /**
             * Batch Id
             * @description Shared by the variations created together.
             */
            batch_id: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** GenerationBatch */
        GenerationBatch: {
            /**
             * Batch Id
             * Format: uuid
             */
            batch_id: string;
            /** Items */
            items: components["schemas"]["Generation"][];
        };
        /** GenerationBatchCreate */
        GenerationBatchCreate: {
            /** Request */
            request: components["schemas"]["ImageGenerationCreate"] | components["schemas"]["VideoGenerationCreate"];
            /**
             * Count
             * @description How many variations (1 to 4), each its own generation and job. Seeds: the request's seed + i, or a random seed per item chosen and recorded by the server.
             */
            count: number;
        };
        /** GenerationCapabilities */
        GenerationCapabilities: {
            /**
             * Available Kinds
             * @description Kinds that can be generated on this server; empty when no engine is configured (show 'not available on this server').
             */
            available_kinds: ("image" | "video")[];
            /**
             * Engines
             * @description Configured engines (at most one for now); empty by default.
             */
            engines: components["schemas"]["GenerationEngineInfo"][];
        };
        /** GenerationEngineInfo */
        GenerationEngineInfo: {
            /** Name */
            name: string;
            /** Kinds */
            kinds: ("image" | "video")[];
        };
        /** GenerationError */
        GenerationError: {
            /**
             * Code
             * @description For example generation_engine_unavailable, input_media_unavailable, invalid_engine_output, or an engine-specific code.
             */
            code: string;
            /** Message */
            message: string;
        };
        /** GenerationList */
        GenerationList: {
            /** Items */
            items: components["schemas"]["Generation"][];
            /** Next Cursor */
            next_cursor: string | null;
        };
        /** GenerationPreset */
        GenerationPreset: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Name */
            name: string;
            /**
             * Kind
             * @enum {string}
             */
            kind: "image" | "video";
            /** Prompt */
            prompt: string;
            /** Parameters */
            parameters: {
                [key: string]: unknown;
            };
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** GenerationPresetCreate */
        GenerationPresetCreate: {
            /** Name */
            name: string;
            /**
             * Kind
             * @default image
             * @enum {string}
             */
            kind?: "image" | "video";
            /**
             * Prompt
             * @description 1 to 2000 characters, surrounding whitespace removed.
             */
            prompt: string;
            /**
             * Parameters
             * @description Parameters of the kind (same rules as POST /api/v1/generations).
             */
            parameters?: {
                [key: string]: unknown;
            };
        };
        /** GenerationPresetList */
        GenerationPresetList: {
            /** Items */
            items: components["schemas"]["GenerationPreset"][];
        };
        /** GenerationPresetUpdate */
        GenerationPresetUpdate: {
            /** Name */
            name?: string | null;
            /** Prompt */
            prompt?: string | null;
            /** Parameters */
            parameters?: {
                [key: string]: unknown;
            } | null;
        };
        /** GenerationProvider */
        GenerationProvider: {
            /** Name */
            name: string;
            /** Label */
            label: string;
            /**
             * Location
             * @description local: a server on the owner's machine or network; remote: a third party.
             * @enum {string}
             */
            location: "local" | "remote";
            /** Capabilities */
            capabilities: ("text_to_image" | "image_to_image" | "style_reference" | "video" | "text")[];
            /**
             * Status
             * @description not_configured (the default: its environment variables are not set), misconfigured, unreachable (configured but did not answer), available.
             * @enum {string}
             */
            status: "not_configured" | "misconfigured" | "unreachable" | "available";
            /** Message */
            message: string;
            /**
             * Quality
             * @description Quality declared by the owner (1-5), if configured.
             */
            quality: number | null;
            /**
             * Cost
             * @description Cost per request declared by the owner; 0 for local servers; null if unknown.
             */
            cost: number | null;
            /**
             * Setup
             * @description Server environment variables that enable it.
             */
            setup: string[];
            /** Note */
            note: string;
        };
        /** GenerationProviders */
        GenerationProviders: {
            /** Providers */
            providers: components["schemas"]["GenerationProvider"][];
            /**
             * Selection
             * @description Order policy of the server.
             * @enum {string}
             */
            selection: "cost" | "quality";
            /**
             * Order
             * @description Explicit order set by the owner, if any.
             */
            order: string[];
            quota: components["schemas"]["GenerationQuota"];
        };
        /** GenerationQuota */
        GenerationQuota: {
            /**
             * Limit
             * @description Requests per 24 hours; null when unlimited.
             */
            limit: number | null;
            /** Used */
            used: number;
            /** Remaining */
            remaining: number | null;
        };
        /** GraphEdgeOut */
        GraphEdgeOut: {
            /** Id */
            id: string;
            /** Source */
            source: string;
            /** Source Port */
            source_port: string;
            /** Target */
            target: string;
            /** Target Port */
            target_port: string;
        };
        /** GraphNodeOut */
        GraphNodeOut: {
            /** Id */
            id: string;
            /** Type */
            type: string;
            /** Position */
            position: {
                [key: string]: number;
            };
            /** Params */
            params: {
                [key: string]: unknown;
            };
        };
        /** GraphOut */
        GraphOut: {
            /** Nodes */
            nodes: components["schemas"]["GraphNodeOut"][];
            /** Edges */
            edges: components["schemas"]["GraphEdgeOut"][];
        };
        /** HealthChecks */
        HealthChecks: {
            database: components["schemas"]["DependencyCheck"];
            redis: components["schemas"]["DependencyCheck"];
        };
        /** HealthResponse */
        HealthResponse: {
            /**
             * Status
             * @description "ok" when every dependency check passed, otherwise "degraded".
             * @enum {string}
             */
            status: "ok" | "degraded";
            /** Service */
            service: string;
            /** Version */
            version: string;
            /** Environment */
            environment: string;
            /**
             * Timestamp
             * Format: date-time
             * @description When the dependency checks were run (results are cached briefly).
             */
            timestamp: string;
            checks: components["schemas"]["HealthChecks"];
        };
        /** ImageGenerationCreate */
        ImageGenerationCreate: {
            /**
             * Prompt
             * @description 1 to 2000 characters, surrounding whitespace removed.
             */
            prompt: string;
            /**
             * Input Media Ids
             * @description Up to 4 distinct media of the caller, ready (for example a reference image). Image generation takes images; video generation takes images or videos.
             */
            input_media_ids?: string[];
            /**
             * Style Reference Ids
             * @description Images of the caller used as style references (only providers declaring the style_reference capability accept them; otherwise 503).
             */
            style_reference_ids?: string[];
            /**
             * Project Id
             * @description One of the caller's projects (not in the trash).
             */
            project_id?: string | null;
            /** Provider */
            provider?: string | null;
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            kind: "image";
            parameters?: components["schemas"]["ImageParameters"];
        };
        /** ImageParameters */
        ImageParameters: {
            /** Aspect Ratio */
            aspect_ratio?: ("1:1" | "4:3" | "3:4" | "3:2" | "2:3" | "16:9" | "9:16" | "21:9") | null;
            /** Width */
            width?: number | null;
            /** Height */
            height?: number | null;
            /** Steps */
            steps?: number | null;
            /** Seed */
            seed?: number | null;
            /** Guidance Scale */
            guidance_scale?: number | null;
            /** Negative Prompt */
            negative_prompt?: string | null;
            /**
             * Strength
             * @description Image-to-image only: how far the result may move away from the reference image (low keeps it close).
             */
            strength?: number | null;
        };
        /** Job */
        Job: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Type */
            type: string;
            /**
             * Status
             * @enum {string}
             */
            status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
            /** Progress */
            progress: number;
            /** Attempts */
            attempts: number;
            /** Max Attempts */
            max_attempts: number;
            /** Result */
            result: {
                [key: string]: unknown;
            } | null;
            error: components["schemas"]["JobError"] | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** JobError */
        JobError: {
            /** Code */
            code: string;
            /** Message */
            message: string;
        };
        /** KeyframeState */
        KeyframeState: {
            /** At Ms */
            at_ms: number;
            /** Value */
            value: number;
            /**
             * Easing
             * @default linear
             * @enum {string}
             */
            easing: "linear" | "ease";
        };
        /** LivenessResponse */
        LivenessResponse: {
            /**
             * Status
             * @constant
             */
            status: "ok";
        };
        /** Media */
        Media: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Project Id */
            project_id: string | null;
            /** Filename */
            filename: string;
            /** Content Type */
            content_type: string;
            /** Size Bytes */
            size_bytes: number;
            /** Checksum Sha256 */
            checksum_sha256: string;
            /**
             * Status
             * @enum {string}
             */
            status: "pending_upload" | "processing" | "ready" | "failed";
            /** Received Bytes */
            received_bytes: number;
            /** Width */
            width: number | null;
            /** Height */
            height: number | null;
            /** Duration Ms */
            duration_ms: number | null;
            /**
             * Metadata Source
             * @description Who measured width, height and duration_ms: server (decoded by the server: JPEG, PNG, WebP, TIFF images, WAV duration), client (reported by the owner's client with PATCH /api/v1/media/{id}/metadata, range-checked only), or null when none is known.
             */
            metadata_source: ("server" | "client") | null;
            /** Thumbnail Available */
            thumbnail_available: boolean;
            /** @description Why the media failed (its latest failed processing job); null otherwise. */
            error: components["schemas"]["MediaFailure"] | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /** Version */
            version: number;
            /** @description Whether a preview exists, its status and why it is missing. */
            readonly preview: components["schemas"]["MediaPreview"];
        };
        /** MediaCompleted */
        MediaCompleted: {
            media: components["schemas"]["Media"];
            /**
             * Job Id
             * Format: uuid
             */
            job_id: string;
        };
        /** MediaCreate */
        MediaCreate: {
            /**
             * Filename
             * @description Original file name.
             */
            filename: string;
            /**
             * Content Type
             * @description MIME type; must be in the allowlist (otherwise 415 unsupported_media_type).
             */
            content_type: string;
            /**
             * Size Bytes
             * @description Exact size of the file in bytes.
             */
            size_bytes: number;
            /**
             * Checksum Sha256
             * @description SHA-256 of the whole file, hexadecimal.
             */
            checksum_sha256: string;
            /** Project Id */
            project_id?: string | null;
        };
        /** MediaCreated */
        MediaCreated: {
            media: components["schemas"]["Media"];
            upload: components["schemas"]["UploadTarget"];
        };
        /** MediaFailure */
        MediaFailure: {
            /**
             * Code
             * @description For example checksum_mismatch, content_type_mismatch, invalid_image.
             */
            code: string;
            /** Message */
            message: string;
        };
        /** MediaList */
        MediaList: {
            /** Items */
            items: components["schemas"]["Media"][];
            /** Next Cursor */
            next_cursor: string | null;
        };
        /**
         * MediaMetadataUpdate
         * @description Metadata the owner's client read while decoding the file on the device.
         *
         *     Omitted (or null) fields are left unchanged. Ranges only are checked: the
         *     server does not decode these formats, so it cannot verify the values.
         */
        MediaMetadataUpdate: {
            /**
             * Duration Ms
             * @description Duration in milliseconds (video and audio; at most 24 hours).
             */
            duration_ms?: number | null;
            /**
             * Width
             * @description Displayed width in pixels (video, HEIC/HEIF); sent with height.
             */
            width?: number | null;
            /**
             * Height
             * @description Displayed height in pixels (video, HEIC/HEIF); sent with width.
             */
            height?: number | null;
        };
        /**
         * MediaPreview
         * @description Whether the server has a preview (thumbnail) of the media, and why not.
         */
        MediaPreview: {
            /**
             * Status
             * @description available: a thumbnail exists. pending: it is being made. unavailable: the server makes no preview for this file (the original is kept). failed: processing failed.
             * @enum {string}
             */
            status: "available" | "pending" | "unavailable" | "failed";
            /**
             * Reason
             * @description Why there is no preview, null when available or pending. heic, video, audio: format not previewed on the server (the client decodes it); raw: camera RAW photo, never decoded on the server (decoded on the device, the original is kept); unsupported_format: another format without preview; processing_failed: the media failed; not_generated: no thumbnail was made for this image.
             */
            reason: ("heic" | "raw" | "video" | "audio" | "unsupported_format" | "processing_failed" | "not_generated") | null;
        };
        /** MessageCreate */
        MessageCreate: {
            /** Content */
            content: string;
        };
        /** MessageExchange */
        MessageExchange: {
            user_message: components["schemas"]["AssistantMessage"];
            reply: components["schemas"]["AssistantMessage"];
        };
        /** NodeError */
        NodeError: {
            /** Code */
            code: string;
            /** Message */
            message: string;
        };
        /** NodePosition */
        NodePosition: {
            /** X */
            x: number;
            /** Y */
            y: number;
        };
        /** NodeTypeCatalog */
        NodeTypeCatalog: {
            /** Node Types */
            node_types: components["schemas"]["NodeTypeSpec"][];
        };
        /** NodeTypeSpec */
        NodeTypeSpec: {
            /** Type */
            type: string;
            /** Label */
            label: string;
            /**
             * Category
             * @enum {string}
             */
            category: "input" | "transform" | "adjust" | "ai" | "output";
            /** Description */
            description: string;
            /** Inputs */
            inputs: components["schemas"]["PortSpec"][];
            /** Outputs */
            outputs: components["schemas"]["PortSpec"][];
            /** Params */
            params: components["schemas"]["ParamSpec"][];
            /** Available */
            available: boolean;
            /** Unavailable Reason */
            unavailable_reason: string | null;
        };
        /** OperationCatalog */
        OperationCatalog: {
            /**
             * Catalog Version
             * @description Incremented when a type is removed or changes incompatibly; types and optional fields may be added without a change.
             * @default 1
             */
            catalog_version: number;
            /**
             * Json Schema Dialect
             * @default https://json-schema.org/draft/2020-12/schema
             */
            json_schema_dialect: string;
            /**
             * Reserved Namespaces
             * @description Namespaces written by the server only (refused in POST .../operations).
             */
            reserved_namespaces: string[];
            /** Namespaces */
            namespaces: components["schemas"]["OperationNamespace"][];
            /**
             * Types
             * @description Ordered by type.
             */
            types: components["schemas"]["OperationTypeDescription"][];
        };
        /** OperationNamespace */
        OperationNamespace: {
            /**
             * Namespace
             * @description E.g. "video"; its types start with "video.".
             */
            namespace: string;
            /**
             * State Endpoint
             * @description The endpoint returning the replayed state.
             */
            state_endpoint: string;
            /**
             * State Schema Version
             * @description schema_version of that state.
             */
            state_schema_version: number;
            /**
             * Project Kinds
             * @description Project kinds the state endpoint answers for (others: 409).
             */
            project_kinds: string[];
        };
        /** OperationTypeDescription */
        OperationTypeDescription: {
            /**
             * Type
             * @description Full type, e.g. "video.clip_trim".
             */
            type: string;
            /** Namespace */
            namespace: string;
            /**
             * Name
             * @description The type without its namespace, e.g. "clip_trim".
             */
            name: string;
            /** Description */
            description: string;
            /**
             * Parameters Schema
             * @description JSON Schema (draft 2020-12) of the parameters object. Values are absolute. Validation is strict (numbers must be JSON numbers, booleans JSON booleans, unknown fields refused); rules across fields and against the project (media, clips, durations) are stated in the description.
             */
            parameters_schema: {
                [key: string]: unknown;
            };
        };
        /** ParamSpec */
        ParamSpec: {
            /** Name */
            name: string;
            /**
             * Kind
             * @enum {string}
             */
            kind: "integer" | "number" | "enum" | "text" | "boolean" | "media";
            /** Label */
            label: string;
            /** Required */
            required: boolean;
            /** Default */
            default: unknown;
            /** Minimum */
            minimum: number | null;
            /** Maximum */
            maximum: number | null;
            /** Options */
            options: string[];
            /** Max Length */
            max_length: number | null;
            /** Help */
            help: string;
        };
        /** PasswordChange */
        PasswordChange: {
            /** Current Password */
            current_password: string;
            /**
             * New Password
             * @description 10 to 128 characters.
             */
            new_password: string;
        };
        /** PasswordResetConfirm */
        PasswordResetConfirm: {
            /** Token */
            token: string;
            /**
             * New Password
             * @description 10 to 128 characters.
             */
            new_password: string;
        };
        /** PasswordResetRequest */
        PasswordResetRequest: {
            /** Email */
            email: string;
        };
        /** PhotoAdjustState */
        PhotoAdjustState: {
            /**
             * Exposure
             * @default 0
             */
            exposure: number;
            /**
             * Contrast
             * @default 0
             */
            contrast: number;
            /**
             * Highlights
             * @default 0
             */
            highlights: number;
            /**
             * Shadows
             * @default 0
             */
            shadows: number;
            /**
             * Whites
             * @default 0
             */
            whites: number;
            /**
             * Blacks
             * @default 0
             */
            blacks: number;
            /**
             * Temperature
             * @default 0
             */
            temperature: number;
            /**
             * Tint
             * @default 0
             */
            tint: number;
            /**
             * Vibrance
             * @default 0
             */
            vibrance: number;
            /**
             * Saturation
             * @default 0
             */
            saturation: number;
        };
        /** PhotoCropState */
        PhotoCropState: {
            /**
             * X
             * @default 0
             */
            x: number;
            /**
             * Y
             * @default 0
             */
            y: number;
            /**
             * Width
             * @default 1
             */
            width: number;
            /**
             * Height
             * @default 1
             */
            height: number;
            /** Aspect Ratio */
            aspect_ratio: string | null;
        };
        /** PhotoCurvesState */
        PhotoCurvesState: {
            /** Rgb */
            rgb: number[][];
            /** Red */
            red: number[][];
            /** Green */
            green: number[][];
            /** Blue */
            blue: number[][];
        };
        /** PhotoDetailState */
        PhotoDetailState: {
            /**
             * Sharpness
             * @default 0
             */
            sharpness: number;
            /**
             * Clarity
             * @default 0
             */
            clarity: number;
        };
        /** PhotoFlipState */
        PhotoFlipState: {
            /**
             * Horizontal
             * @default false
             */
            horizontal: boolean;
            /**
             * Vertical
             * @default false
             */
            vertical: boolean;
        };
        /** PhotoGradeState */
        PhotoGradeState: {
            shadows: components["schemas"]["PhotoGradeWheelState"];
            midtones: components["schemas"]["PhotoGradeWheelState"];
            highlights: components["schemas"]["PhotoGradeWheelState"];
            /**
             * Balance
             * @default 0
             */
            balance: number;
        };
        /** PhotoGradeWheelState */
        PhotoGradeWheelState: {
            /**
             * Hue
             * @default 0
             */
            hue: number;
            /**
             * Amount
             * @default 0
             */
            amount: number;
            /**
             * Luminance
             * @default 0
             */
            luminance: number;
        };
        /** PhotoHslRangeState */
        PhotoHslRangeState: {
            /**
             * Hue
             * @default 0
             */
            hue: number;
            /**
             * Saturation
             * @default 0
             */
            saturation: number;
            /**
             * Luminance
             * @default 0
             */
            luminance: number;
        };
        /** PhotoHslState */
        PhotoHslState: {
            red: components["schemas"]["PhotoHslRangeState"];
            orange: components["schemas"]["PhotoHslRangeState"];
            yellow: components["schemas"]["PhotoHslRangeState"];
            green: components["schemas"]["PhotoHslRangeState"];
            aqua: components["schemas"]["PhotoHslRangeState"];
            blue: components["schemas"]["PhotoHslRangeState"];
            purple: components["schemas"]["PhotoHslRangeState"];
            magenta: components["schemas"]["PhotoHslRangeState"];
        };
        /** PhotoLayerMaskState */
        PhotoLayerMaskState: {
            /**
             * Kind
             * @default full
             * @enum {string}
             */
            kind: "full" | "brush" | "linear" | "radial";
            /**
             * Invert
             * @default false
             */
            invert: boolean;
            linear: components["schemas"]["PhotoLinearMaskState"] | null;
            radial: components["schemas"]["PhotoRadialMaskState"] | null;
            /** Strokes */
            strokes: components["schemas"]["PhotoMaskStrokeState"][];
        };
        /** PhotoLayerState */
        PhotoLayerState: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Name */
            name: string;
            /**
             * Visible
             * @default true
             */
            visible: boolean;
            /**
             * Opacity
             * @default 1
             */
            opacity: number;
            adjust: components["schemas"]["PhotoAdjustState"];
            mask: components["schemas"]["PhotoLayerMaskState"];
        };
        /** PhotoLevelsState */
        PhotoLevelsState: {
            /**
             * Black
             * @default 0
             */
            black: number;
            /**
             * White
             * @default 255
             */
            white: number;
            /**
             * Gamma
             * @default 1
             */
            gamma: number;
            /**
             * Output Black
             * @default 0
             */
            output_black: number;
            /**
             * Output White
             * @default 255
             */
            output_white: number;
        };
        /** PhotoLinearMaskState */
        PhotoLinearMaskState: {
            /** X1 */
            x1: number;
            /** Y1 */
            y1: number;
            /** X2 */
            x2: number;
            /** Y2 */
            y2: number;
        };
        /** PhotoLutState */
        PhotoLutState: {
            /** Name */
            name: string | null;
            /**
             * Size
             * @default 0
             */
            size: number;
            /**
             * Data
             * @description Base64 RGB triples, red fastest; null: no LUT.
             */
            data: string | null;
            /**
             * Intensity
             * @default 100
             */
            intensity: number;
        };
        /** PhotoMaskStrokeState */
        PhotoMaskStrokeState: {
            /**
             * Mode
             * @enum {string}
             */
            mode: "paint" | "erase";
            /** Size */
            size: number;
            /** Hardness */
            hardness: number;
            /** Flow */
            flow: number;
            /** Points */
            points: number[][];
        };
        /** PhotoRadialMaskState */
        PhotoRadialMaskState: {
            /** Cx */
            cx: number;
            /** Cy */
            cy: number;
            /** Rx */
            rx: number;
            /** Ry */
            ry: number;
            /** Feather */
            feather: number;
        };
        /** PhotoRotationState */
        PhotoRotationState: {
            /**
             * Quarter Turns
             * @description Clockwise quarter turns, 0..3.
             * @default 0
             */
            quarter_turns: number;
            /**
             * Angle
             * @description Fine straightening in degrees, -45..45.
             * @default 0
             */
            angle: number;
        };
        /** PhotoState */
        PhotoState: {
            /**
             * Schema Version
             * @description Version of this contract; incremented on incompatible changes.
             * @default 1
             */
            schema_version: number;
            /**
             * Project Id
             * Format: uuid
             */
            project_id: string;
            /**
             * Head Sequence
             * @description The state is computed from the log up to here.
             */
            head_sequence: number;
            /**
             * Source Media Id
             * @description Media of the effective photo.source, or null. It may have been deleted from the library since.
             */
            source_media_id: string | null;
            adjust: components["schemas"]["PhotoAdjustState"];
            crop: components["schemas"]["PhotoCropState"];
            rotation: components["schemas"]["PhotoRotationState"];
            flip: components["schemas"]["PhotoFlipState"];
            curves: components["schemas"]["PhotoCurvesState"];
            levels: components["schemas"]["PhotoLevelsState"];
            hsl: components["schemas"]["PhotoHslState"];
            detail: components["schemas"]["PhotoDetailState"];
            vignette: components["schemas"]["PhotoVignetteState"];
            grade: components["schemas"]["PhotoGradeState"];
            lut: components["schemas"]["PhotoLutState"];
            /**
             * Layers
             * @description Adjustment layers, bottom first (applied in this order).
             */
            layers: components["schemas"]["PhotoLayerState"][];
            /**
             * Applied Sequences
             * @description Sequences of the effective photo operations, in order.
             */
            applied_sequences: number[];
            /**
             * Ignored Sequences
             * @description Effective operations that are not registered photo operations (other namespaces, legacy types or invalid stored parameters), in order.
             */
            ignored_sequences: number[];
        };
        /** PhotoVignetteState */
        PhotoVignetteState: {
            /**
             * Amount
             * @default 0
             */
            amount: number;
            /**
             * Midpoint
             * @default 50
             */
            midpoint: number;
            /**
             * Feather
             * @default 50
             */
            feather: number;
            /**
             * Roundness
             * @default 0
             */
            roundness: number;
        };
        /** PortSpec */
        PortSpec: {
            /** Name */
            name: string;
            /**
             * Type
             * @enum {string}
             */
            type: "image" | "text";
            /** Label */
            label: string;
            /** Required */
            required: boolean;
        };
        /** Project */
        Project: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Name */
            name: string;
            /**
             * Kind
             * @enum {string}
             */
            kind: "photo" | "video" | "audio" | "mixed";
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /**
             * Version
             * @description Send it in If-Match to update the project.
             */
            version: number;
            /**
             * Head Sequence
             * @description Sequence of the last operation; 0 when none.
             */
            head_sequence: number;
            /**
             * Deleted At
             * @description Set while the project is in the trash.
             */
            deleted_at: string | null;
        };
        /** ProjectCreate */
        ProjectCreate: {
            /**
             * Name
             * @description 1 to 200 characters, surrounding whitespace removed.
             */
            name: string;
            /**
             * Kind
             * @enum {string}
             */
            kind: "photo" | "video" | "audio" | "mixed";
        };
        /** ProjectDuplicate */
        ProjectDuplicate: {
            /**
             * Name
             * @description Name of the copy; defaults to "<name> (copy)".
             */
            name?: string | null;
        };
        /**
         * ProjectHistoryRevert
         * @description Undo, or restore a version: appends a history.revert operation.
         */
        ProjectHistoryRevert: {
            /**
             * Base Sequence
             * @description The project's head_sequence the client is based on; otherwise 409 sequence_conflict.
             */
            base_sequence: number;
            /**
             * Client Operation Id
             * Format: uuid
             * @description Generated by the client; re-sending it returns the existing operation.
             */
            client_operation_id: string;
            /** Author Device */
            author_device?: string | null;
        };
        /** ProjectOperation */
        ProjectOperation: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Project Id
             * Format: uuid
             */
            project_id: string;
            /**
             * Sequence
             * @description Assigned by the server: 1..n without gaps.
             */
            sequence: number;
            /** Type */
            type: string;
            /** Parameters */
            parameters: {
                [key: string]: unknown;
            };
            /**
             * Client Operation Id
             * Format: uuid
             */
            client_operation_id: string;
            /** Author Device */
            author_device: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
        };
        /** ProjectOperationCreate */
        ProjectOperationCreate: {
            /**
             * Type
             * @description Namespaced type, e.g. "photo.adjust_exposure".
             */
            type: string;
            /**
             * Parameters
             * @description JSON object, at most 65536 bytes once serialized.
             */
            parameters: {
                [key: string]: unknown;
            };
            /**
             * Base Sequence
             * @description The project's head_sequence the client is based on; otherwise 409 sequence_conflict.
             */
            base_sequence: number;
            /**
             * Client Operation Id
             * Format: uuid
             * @description Generated by the client; re-sending it returns the existing operation.
             */
            client_operation_id: string;
            /** Author Device */
            author_device?: string | null;
        };
        /** ProjectOperationPage */
        ProjectOperationPage: {
            /** Items */
            items: components["schemas"]["ProjectOperation"][];
            /** Next Cursor */
            next_cursor: string | null;
        };
        /** ProjectPage */
        ProjectPage: {
            /** Items */
            items: components["schemas"]["Project"][];
            /** Next Cursor */
            next_cursor: string | null;
        };
        /** ProjectUpdate */
        ProjectUpdate: {
            /** Name */
            name?: string | null;
        };
        /** ProjectVersion */
        ProjectVersion: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Project Id
             * Format: uuid
             */
            project_id: string;
            /** Name */
            name: string;
            /**
             * Sequence
             * @description Head sequence of the project when the version was made.
             */
            sequence: number;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
        };
        /** ProjectVersionCreate */
        ProjectVersionCreate: {
            /**
             * Name
             * @description 1 to 200 characters, surrounding whitespace removed.
             */
            name: string;
        };
        /** ProjectVersionPage */
        ProjectVersionPage: {
            /** Items */
            items: components["schemas"]["ProjectVersion"][];
            /** Next Cursor */
            next_cursor: string | null;
        };
        /** ReadinessChecks */
        ReadinessChecks: {
            /**
             * Database
             * @enum {string}
             */
            database: "ok" | "error" | "not_configured";
            /**
             * Redis
             * @enum {string}
             */
            redis: "ok" | "error" | "not_configured";
        };
        /** ReadinessResponse */
        ReadinessResponse: {
            /**
             * Status
             * @enum {string}
             */
            status: "ready" | "not_ready";
            checks: components["schemas"]["ReadinessChecks"];
        };
        /** RefreshRequest */
        RefreshRequest: {
            /** Refresh Token */
            refresh_token: string;
        };
        /** Run */
        Run: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Workflow Id
             * Format: uuid
             */
            workflow_id: string;
            /** Workflow Name */
            workflow_name: string;
            /**
             * Trigger
             * @enum {string}
             */
            trigger: "manual" | "media_import";
            /**
             * Status
             * @enum {string}
             */
            status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
            /**
             * Progress
             * @description Share of the executed nodes that finished, 0-100.
             */
            progress: number;
            /** Attempt */
            attempt: number;
            /** Input Media Id */
            input_media_id: string | null;
            error: components["schemas"]["RunError"] | null;
            /** Nodes */
            nodes: components["schemas"]["RunNode"][];
            /** Output Media Ids */
            output_media_ids: string[];
            /** Job Id */
            job_id: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /** Started At */
            started_at: string | null;
            /** Finished At */
            finished_at: string | null;
        };
        /** RunCreate */
        RunCreate: {
            /**
             * Input Media Id
             * @description Image for the “Image from library” nodes that have none of their own.
             */
            input_media_id?: string | null;
        };
        /** RunDetail */
        RunDetail: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Workflow Id
             * Format: uuid
             */
            workflow_id: string;
            /** Workflow Name */
            workflow_name: string;
            /**
             * Trigger
             * @enum {string}
             */
            trigger: "manual" | "media_import";
            /**
             * Status
             * @enum {string}
             */
            status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
            /**
             * Progress
             * @description Share of the executed nodes that finished, 0-100.
             */
            progress: number;
            /** Attempt */
            attempt: number;
            /** Input Media Id */
            input_media_id: string | null;
            error: components["schemas"]["RunError"] | null;
            /** Nodes */
            nodes: components["schemas"]["RunNode"][];
            /** Output Media Ids */
            output_media_ids: string[];
            /** Job Id */
            job_id: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /** Started At */
            started_at: string | null;
            /** Finished At */
            finished_at: string | null;
            /** Logs */
            logs: components["schemas"]["RunLogEntry"][];
        };
        /** RunError */
        RunError: {
            /** Code */
            code: string;
            /** Message */
            message: string;
            /** Node Id */
            node_id: string | null;
        };
        /** RunList */
        RunList: {
            /** Items */
            items: components["schemas"]["Run"][];
        };
        /** RunLogEntry */
        RunLogEntry: {
            /** Id */
            id: number;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Level
             * @enum {string}
             */
            level: "info" | "error";
            /** Node Id */
            node_id: string | null;
            /** Message */
            message: string;
        };
        /** RunNode */
        RunNode: {
            /** Node Id */
            node_id: string;
            /** Node Type */
            node_type: string;
            /** Position */
            position: number;
            /**
             * Status
             * @enum {string}
             */
            status: "pending" | "running" | "succeeded" | "failed" | "skipped" | "cancelled";
            error: components["schemas"]["NodeError"] | null;
            /** Width */
            width: number | null;
            /** Height */
            height: number | null;
            /** Format */
            format: string | null;
            /** Text Length */
            text_length: number | null;
            /** Output Media Id */
            output_media_id: string | null;
            /** Started At */
            started_at: string | null;
            /** Finished At */
            finished_at: string | null;
        };
        /** SessionList */
        SessionList: {
            /** Items */
            items: components["schemas"]["SessionResponse"][];
        };
        /**
         * SessionResponse
         * @description A signed-in device. Tokens are never returned, only metadata.
         */
        SessionResponse: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /**
             * Device Label
             * @description Readable label derived from the User-Agent, e.g. 'Safari on iPhone'.
             */
            device_label: string;
            /**
             * User Agent
             * @description User-Agent sent at sign-in (255 characters max).
             */
            user_agent: string | null;
            /**
             * Created At
             * Format: date-time
             * @description Sign-in time.
             */
            created_at: string;
            /**
             * Last Used At
             * Format: date-time
             * @description Last sign-in or token refresh of this session (refreshed about every access-token lifetime while the device is in use).
             */
            last_used_at: string;
            /**
             * Current
             * @description True for the session making this request.
             */
            current: boolean;
        };
        /** SessionsRevoked */
        SessionsRevoked: {
            /**
             * Revoked
             * @description Number of sessions signed out.
             */
            revoked: number;
        };
        /** SignIn */
        SignIn: {
            /** Email */
            email: string;
            /** Password */
            password: string;
        };
        /** SignedLink */
        SignedLink: {
            /** Url */
            url: string;
            /**
             * Expires At
             * Format: date-time
             */
            expires_at: string;
        };
        /** TokenResponse */
        TokenResponse: {
            /** Access Token */
            access_token: string;
            /**
             * Token Type
             * @default bearer
             * @constant
             */
            token_type: "bearer";
            /**
             * Access Expires At
             * Format: date-time
             */
            access_expires_at: string;
            /** Refresh Token */
            refresh_token: string;
            /**
             * Refresh Expires At
             * Format: date-time
             */
            refresh_expires_at: string;
            account: components["schemas"]["AccountResponse"];
        };
        /** UploadProgress */
        UploadProgress: {
            /** Received Bytes */
            received_bytes: number;
        };
        /** UploadStatus */
        UploadStatus: {
            /** Received Bytes */
            received_bytes: number;
            /** Size Bytes */
            size_bytes: number;
            /** @description A fresh signed upload target while the media waits for its content. */
            upload: components["schemas"]["UploadTarget"] | null;
        };
        /** UploadTarget */
        UploadTarget: {
            /**
             * Url
             * @description Signed URL; no bearer token is needed.
             */
            url: string;
            /**
             * Method
             * @default PUT
             * @constant
             */
            method: "PUT";
            /**
             * Expires At
             * Format: date-time
             */
            expires_at: string;
            /**
             * Chunk Size
             * @description Maximum size of one request body (one Content-Range chunk); larger bodies answer 413 chunk_too_large.
             */
            chunk_size: number;
        };
        /** ValidationIssue */
        ValidationIssue: {
            /** Code */
            code: string;
            /** Message */
            message: string;
            /**
             * Severity
             * @enum {string}
             */
            severity: "error" | "warning";
            /** Node Id */
            node_id: string | null;
            /** Edge Id */
            edge_id: string | null;
            /** Param */
            param: string | null;
        };
        /** VideoClipState */
        VideoClipState: {
            /**
             * Clip Id
             * Format: uuid
             */
            clip_id: string;
            /**
             * Media Id
             * Format: uuid
             * @description It may have been deleted from the library since.
             */
            media_id: string;
            /** Track */
            track: number;
            /**
             * Start Ms
             * @description Position on the timeline.
             */
            start_ms: number;
            /**
             * In Ms
             * @description Source in point.
             */
            in_ms: number;
            /**
             * Out Ms
             * @description Source out point; null = the end of the media.
             */
            out_ms: number | null;
            /**
             * Duration Ms
             * @description out_ms - in_ms, or null when out_ms is null (the server does not know the media's length unless its duration_ms was recorded).
             */
            duration_ms: number | null;
            /**
             * End Ms
             * @description start_ms + duration_ms, or null.
             */
            end_ms: number | null;
            /**
             * Gain Db
             * @default 0
             */
            gain_db: number;
            /**
             * Muted
             * @default false
             */
            muted: boolean;
            /**
             * Media Kind
             * @description Kind of the clip's media (null when it is no longer in the library).
             */
            media_kind: ("video" | "audio") | null;
            transition_in: components["schemas"]["VideoTransitionState"] | null;
            transition_out: components["schemas"]["VideoTransitionState"] | null;
            effects: components["schemas"]["VideoEffectsState"];
            look: components["schemas"]["VideoLookState"];
            keyframes: components["schemas"]["VideoKeyframesState"];
        };
        /** VideoEffectsState */
        VideoEffectsState: {
            /**
             * Brightness
             * @default 0
             */
            brightness: number;
            /**
             * Contrast
             * @default 0
             */
            contrast: number;
            /**
             * Saturation
             * @default 0
             */
            saturation: number;
            /**
             * Temperature
             * @default 0
             */
            temperature: number;
        };
        /** VideoGenerationCreate */
        VideoGenerationCreate: {
            /**
             * Prompt
             * @description 1 to 2000 characters, surrounding whitespace removed.
             */
            prompt: string;
            /**
             * Input Media Ids
             * @description Up to 4 distinct media of the caller, ready (for example a reference image). Image generation takes images; video generation takes images or videos.
             */
            input_media_ids?: string[];
            /**
             * Style Reference Ids
             * @description Images of the caller used as style references (only providers declaring the style_reference capability accept them; otherwise 503).
             */
            style_reference_ids?: string[];
            /**
             * Project Id
             * @description One of the caller's projects (not in the trash).
             */
            project_id?: string | null;
            /** Provider */
            provider?: string | null;
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            kind: "video";
            parameters?: components["schemas"]["VideoParameters"];
        };
        /** VideoKeyframesState */
        VideoKeyframesState: {
            /** Opacity */
            opacity: components["schemas"]["KeyframeState"][];
            /** Scale */
            scale: components["schemas"]["KeyframeState"][];
            /** X */
            x: components["schemas"]["KeyframeState"][];
            /** Y */
            y: components["schemas"]["KeyframeState"][];
        };
        /** VideoLookState */
        VideoLookState: {
            /** Name */
            name: string | null;
            /**
             * Size
             * @default 0
             */
            size: number;
            /**
             * Data
             * @description Base64 RGB triples, red fastest.
             */
            data: string | null;
            /**
             * Intensity
             * @default 100
             */
            intensity: number;
        };
        /** VideoParameters */
        VideoParameters: {
            /** Aspect Ratio */
            aspect_ratio?: ("1:1" | "4:3" | "3:4" | "3:2" | "2:3" | "16:9" | "9:16" | "21:9") | null;
            /** Width */
            width?: number | null;
            /** Height */
            height?: number | null;
            /**
             * Duration Ms
             * @description Length of the video (0.5 to 30 s).
             */
            duration_ms?: number | null;
            /** Fps */
            fps?: number | null;
            /** Steps */
            steps?: number | null;
            /** Seed */
            seed?: number | null;
            /** Guidance Scale */
            guidance_scale?: number | null;
            /** Negative Prompt */
            negative_prompt?: string | null;
        };
        /** VideoState */
        VideoState: {
            /**
             * Schema Version
             * @description Version of this contract; incremented on incompatible changes.
             * @default 1
             */
            schema_version: number;
            /**
             * Project Id
             * Format: uuid
             */
            project_id: string;
            /**
             * Head Sequence
             * @description The state is computed from the log up to here.
             */
            head_sequence: number;
            /**
             * Clips
             * @description Ordered by track, start_ms, then clip_id.
             */
            clips: components["schemas"]["VideoClipState"][];
            /**
             * Tracks
             * @description Settings of every track: 0..7 video, 8..15 audio.
             */
            tracks: components["schemas"]["VideoTrackState"][];
            /**
             * Texts
             * @description Text layers ordered by start_ms, then text_id.
             */
            texts: components["schemas"]["VideoTextState"][];
            /**
             * Duration Ms
             * @description End of the last clip or text, 0 for an empty timeline, null when a clip's end is unknown.
             */
            duration_ms: number | null;
            /**
             * Applied Sequences
             * @description Sequences of the effective video operations, in order.
             */
            applied_sequences: number[];
            /**
             * Ignored Sequences
             * @description Effective operations that are not registered video operations, or that could not apply (unknown clip, clip id already used, invalid stored parameters), in order.
             */
            ignored_sequences: number[];
        };
        /** VideoTextState */
        VideoTextState: {
            /**
             * Text Id
             * Format: uuid
             */
            text_id: string;
            /**
             * Kind
             * @enum {string}
             */
            kind: "title" | "subtitle";
            /** Start Ms */
            start_ms: number;
            /** Duration Ms */
            duration_ms: number;
            /** End Ms */
            end_ms: number;
            /** Text */
            text: string;
            /** X */
            x: number;
            /** Y */
            y: number;
            /** Size */
            size: number;
            /** Color */
            color: string;
            /** Background */
            background: string | null;
            /**
             * Align
             * @enum {string}
             */
            align: "left" | "center" | "right";
            /** Bold */
            bold: boolean;
            /** Italic */
            italic: boolean;
        };
        /** VideoTrackState */
        VideoTrackState: {
            /** Track */
            track: number;
            /**
             * Kind
             * @enum {string}
             */
            kind: "video" | "audio";
            /**
             * Gain Db
             * @default 0
             */
            gain_db: number;
            /**
             * Muted
             * @default false
             */
            muted: boolean;
            /**
             * Hidden
             * @default false
             */
            hidden: boolean;
        };
        /** VideoTransitionState */
        VideoTransitionState: {
            /**
             * Kind
             * @enum {string}
             */
            kind: "fade" | "crossfade";
            /** Duration Ms */
            duration_ms: number;
        };
        /** Workflow */
        Workflow: {
            /**
             * Id
             * Format: uuid
             */
            id: string;
            /** Name */
            name: string;
            /** Description */
            description: string;
            graph: components["schemas"]["GraphOut"];
            /**
             * Trigger
             * @enum {string}
             */
            trigger: "manual" | "media_import";
            /** Project Id */
            project_id: string | null;
            /** Version */
            version: number;
            validation: components["schemas"]["WorkflowValidation"];
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** WorkflowCreate */
        WorkflowCreate: {
            /** Name */
            name: string;
            /**
             * Description
             * @default
             */
            description?: string;
            graph?: components["schemas"]["WorkflowGraph"];
            /**
             * Trigger
             * @default manual
             * @enum {string}
             */
            trigger?: "manual" | "media_import";
            /** Project Id */
            project_id?: string | null;
        };
        /** WorkflowEdge */
        WorkflowEdge: {
            /**
             * Id
             * @description 1 to 40 characters: lowercase letters, digits, - and _.
             */
            id: string;
            /**
             * Source
             * @description 1 to 40 characters: lowercase letters, digits, - and _.
             */
            source: string;
            /** Source Port */
            source_port: string;
            /**
             * Target
             * @description 1 to 40 characters: lowercase letters, digits, - and _.
             */
            target: string;
            /** Target Port */
            target_port: string;
        };
        /**
         * WorkflowGraph
         * @description Nodes and connections. Saved even when invalid; see ``validation``.
         */
        WorkflowGraph: {
            /** Nodes */
            nodes?: components["schemas"]["WorkflowNode"][];
            /** Edges */
            edges?: components["schemas"]["WorkflowEdge"][];
        };
        /** WorkflowList */
        WorkflowList: {
            /** Items */
            items: components["schemas"]["Workflow"][];
        };
        /** WorkflowNode */
        WorkflowNode: {
            /**
             * Id
             * @description 1 to 40 characters: lowercase letters, digits, - and _.
             */
            id: string;
            /** Type */
            type: string;
            position?: components["schemas"]["NodePosition"];
            /**
             * Params
             * @description Values of the node type's parameters (GET /node-types).
             */
            params?: {
                [key: string]: boolean | number | string | null;
            };
        };
        /**
         * WorkflowUpdate
         * @description Only the given fields change. ``version``: the version read (409 if it changed).
         */
        WorkflowUpdate: {
            /** Version */
            version?: number | null;
            /** Name */
            name?: string | null;
            /** Description */
            description?: string | null;
            graph?: components["schemas"]["WorkflowGraph"] | null;
            /** Trigger */
            trigger?: ("manual" | "media_import") | null;
            /** Project Id */
            project_id?: string | null;
        };
        /** WorkflowValidation */
        WorkflowValidation: {
            /** Valid */
            valid: boolean;
            /** Issues */
            issues: components["schemas"]["ValidationIssue"][];
            /**
             * Order
             * @description Execution order of the nodes leading to an output.
             */
            order: string[];
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    create_account_api_v1_accounts_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AccountCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AccountResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    get_me_api_v1_accounts_me_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AccountResponse"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    update_me_api_v1_accounts_me_patch: {
        parameters: {
            query?: never;
            header?: {
                /** @description Expected version. */
                "if-match"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AccountUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AccountResponse"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    change_password_api_v1_accounts_me_password_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PasswordChange"];
            };
        };
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    delete_me_api_v1_accounts_me_deletion_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AccountDeletion"];
            };
        };
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    resend_verification_email_api_v1_accounts_me_verification_email_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    confirm_email_api_v1_accounts_email_verification_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EmailVerification"];
            };
        };
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Bad request */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    request_email_change_api_v1_accounts_me_email_change_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EmailChangeRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EmailChangeResponse"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    export_me_api_v1_accounts_me_export_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AccountExport"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    get_status_api_v1_assistant_status_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantStatus"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_conversations_api_v1_assistant_conversations_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationList"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    create_conversation_api_v1_assistant_conversations_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConversationCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Conversation"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Service unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    get_conversation_api_v1_assistant_conversations__conversation_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConversationDetail"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    delete_conversation_api_v1_assistant_conversations__conversation_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    send_message_api_v1_assistant_conversations__conversation_id__messages_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversation_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MessageCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MessageExchange"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Error */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Service unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    confirm_action_api_v1_assistant_conversations__conversation_id__actions__action_id__confirm_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversation_id: string;
                action_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantMessage"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    reject_action_api_v1_assistant_conversations__conversation_id__actions__action_id__reject_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                conversation_id: string;
                action_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantMessage"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_sessions_api_v1_auth_sessions_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionList"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    sign_in_api_v1_auth_sessions_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SignIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TokenResponse"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    refresh_api_v1_auth_refresh_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RefreshRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TokenResponse"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    sign_out_api_v1_auth_sessions_current_delete: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    sign_out_others_api_v1_auth_sessions_others_delete: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionsRevoked"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    revoke_one_session_api_v1_auth_sessions__session_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                session_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    request_password_reset_api_v1_auth_password_reset_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PasswordResetRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown;
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    confirm_password_reset_api_v1_auth_password_reset_confirm_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PasswordResetConfirm"];
            };
        };
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Bad request */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_engines_api_v1_generations_engines_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationCapabilities"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_providers_api_v1_generations_providers_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationProviders"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    create_generation_batch_api_v1_generations_batch_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GenerationBatchCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationBatch"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Service unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_generations_api_v1_generations_get: {
        parameters: {
            query?: {
                project_id?: string | null;
                batch_id?: string | null;
                kind?: ("image" | "video") | null;
                /** @description Only in this status. */
                status?: ("queued" | "running" | "succeeded" | "failed" | "cancelled") | null;
                limit?: number;
                cursor?: string | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationList"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    create_generation_api_v1_generations_post: {
        parameters: {
            query?: never;
            header?: {
                /** @description Optional. A retry with the same key and the same body returns the first generation (200) instead of creating another; a different body answers 409 idempotency_key_reused. */
                "idempotency-key"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ImageGenerationCreate"] | components["schemas"]["VideoGenerationCreate"];
            };
        };
        responses: {
            /** @description Replay of an earlier request with the same Idempotency-Key. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Generation"];
                };
            };
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Generation"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Service unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    get_generation_api_v1_generations__generation_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                generation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Generation"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    cancel_generation_api_v1_generations__generation_id__cancel_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                generation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Generation"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_presets_api_v1_generation_presets_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationPresetList"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    create_preset_api_v1_generation_presets_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GenerationPresetCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationPreset"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    delete_preset_api_v1_generation_presets__preset_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                preset_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    update_preset_api_v1_generation_presets__preset_id__patch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                preset_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GenerationPresetUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationPreset"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    health_health_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HealthResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    live_health_live_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LivenessResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    ready_health_ready_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadinessResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description A dependency is unavailable. */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadinessResponse"];
                };
            };
        };
    };
    get_job_api_v1_jobs__job_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                job_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Job"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    cancel_job_api_v1_jobs__job_id__cancel_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                job_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Job"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_media_api_v1_media_get: {
        parameters: {
            query?: {
                project_id?: string | null;
                /** @description Only media in this status. */
                status?: ("pending_upload" | "processing" | "ready" | "failed") | null;
                /** @description Only media whose filename contains this text (case-insensitive). */
                q?: string | null;
                /** @description Only images, videos or audio files. */
                kind?: ("image" | "video" | "audio") | null;
                /** @description Sort order. */
                sort?: "created_desc" | "created_asc" | "name_asc" | "name_desc" | "size_desc" | "size_asc";
                limit?: number;
                cursor?: string | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MediaList"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    create_media_api_v1_media_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MediaCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MediaCreated"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Payload too large */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Unsupported media type */
            415: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    get_media_api_v1_media__media_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                media_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Media"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    delete_media_api_v1_media__media_id__delete: {
        parameters: {
            query?: never;
            header?: {
                /** @description Expected media version, e.g. 3 or "3"; else no check. 422 invalid_if_match when it is not a version number, 409 version_conflict when outdated. */
                "If-Match"?: string | null;
            };
            path: {
                media_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    report_metadata_api_v1_media__media_id__metadata_patch: {
        parameters: {
            query?: never;
            header?: {
                /** @description Expected media version, e.g. 3 or "3"; else no check. 422 invalid_if_match when it is not a version number, 409 version_conflict when outdated. */
                "If-Match"?: string | null;
            };
            path: {
                media_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MediaMetadataUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Media"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    upload_content_api_v1_media__media_id__content_put: {
        parameters: {
            query: {
                /** @description Expiry of the signed URL (Unix time). */
                expires: string;
                /** @description HMAC-SHA256 signature (hex). */
                signature: string;
            };
            header?: {
                "content-range"?: string | null;
                "content-length"?: number | null;
            };
            path: {
                media_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/octet-stream": string;
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UploadProgress"];
                };
            };
            /** @description Bad request */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not allowed */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Payload too large */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    upload_status_api_v1_media__media_id__upload_status_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                media_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UploadStatus"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    complete_upload_api_v1_media__media_id__complete_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                media_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MediaCompleted"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    download_link_api_v1_media__media_id__download_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                media_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SignedLink"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    thumbnail_link_api_v1_media__media_id__thumbnail_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                media_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SignedLink"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    media_file_api_v1_media__media_id__file_get: {
        parameters: {
            query: {
                /** @description Expiry of the signed URL (Unix time). */
                expires: string;
                /** @description HMAC-SHA256 signature (hex). */
                signature: string;
            };
            header?: {
                Range?: string | null;
            };
            path: {
                media_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The whole file. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": string;
                };
            };
            /** @description The requested range. */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": string;
                };
            };
            /** @description Not allowed */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Range not satisfiable */
            416: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    thumbnail_file_api_v1_media__media_id__thumbnail_file_get: {
        parameters: {
            query: {
                /** @description Expiry of the signed URL (Unix time). */
                expires: string;
                /** @description HMAC-SHA256 signature (hex). */
                signature: string;
            };
            header?: {
                Range?: string | null;
            };
            path: {
                media_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description JPEG thumbnail. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "image/jpeg": string;
                };
            };
            /** @description The requested range. */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "image/jpeg": string;
                };
            };
            /** @description Not allowed */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Range not satisfiable */
            416: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    get_operation_catalog_api_v1_projects_operation_types_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OperationCatalog"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_projects_api_v1_projects_get: {
        parameters: {
            query?: {
                /** @description Page size (default 50, maximum 200). */
                limit?: number;
                /** @description next_cursor of the previous page (opaque). */
                cursor?: string | null;
                include_deleted?: boolean;
                /** @description Only the projects in the trash. */
                only_deleted?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectPage"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    create_project_api_v1_projects_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProjectCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Project"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    get_project_api_v1_projects__project_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Project"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    delete_project_api_v1_projects__project_id__delete: {
        parameters: {
            query?: {
                permanent?: boolean;
            };
            header?: {
                /** @description Project version the change is based on, e.g. 3 or "3"; else no check. */
                "If-Match"?: string | null;
            };
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    update_project_api_v1_projects__project_id__patch: {
        parameters: {
            query?: never;
            header?: {
                /** @description Project version the change is based on, e.g. 3 or "3"; else no check. */
                "If-Match"?: string | null;
            };
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProjectUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Project"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    restore_project_api_v1_projects__project_id__restore_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Project"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    duplicate_project_api_v1_projects__project_id__duplicate_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ProjectDuplicate"] | null;
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Project"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_operations_api_v1_projects__project_id__operations_get: {
        parameters: {
            query?: {
                after_sequence?: number;
                /** @description Page size (default 50, maximum 200). */
                limit?: number;
                /** @description next_cursor of the previous page (opaque). */
                cursor?: string | null;
            };
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectOperationPage"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    append_operation_api_v1_projects__project_id__operations_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProjectOperationCreate"];
            };
        };
        responses: {
            /** @description Retry: the operation with this client_operation_id already exists. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectOperation"];
                };
            };
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectOperation"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    undo_operation_api_v1_projects__project_id__operations_undo_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProjectHistoryRevert"];
            };
        };
        responses: {
            /** @description Retry: the operation with this client_operation_id already exists. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectOperation"];
                };
            };
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectOperation"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    redo_operation_api_v1_projects__project_id__operations_redo_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProjectHistoryRevert"];
            };
        };
        responses: {
            /** @description Retry: the operation with this client_operation_id already exists. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectOperation"];
                };
            };
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectOperation"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_versions_api_v1_projects__project_id__versions_get: {
        parameters: {
            query?: {
                /** @description Page size (default 50, maximum 200). */
                limit?: number;
                /** @description next_cursor of the previous page (opaque). */
                cursor?: string | null;
            };
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectVersionPage"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    create_version_api_v1_projects__project_id__versions_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProjectVersionCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectVersion"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    restore_version_api_v1_projects__project_id__versions__version_id__restore_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
                version_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProjectHistoryRevert"];
            };
        };
        responses: {
            /** @description Retry: the operation with this client_operation_id already exists. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectOperation"];
                };
            };
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectOperation"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    delete_version_api_v1_projects__project_id__versions__version_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
                version_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    get_photo_state_api_v1_projects__project_id__photo_state_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PhotoState"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    get_video_state_api_v1_projects__project_id__video_state_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VideoState"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    get_audio_state_api_v1_projects__project_id__audio_state_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AudioState"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_node_types_api_v1_workflows_node_types_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NodeTypeCatalog"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_all_runs_api_v1_workflows_runs_get: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RunList"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    get_run_api_v1_workflows_runs__run_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RunDetail"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    delete_run_api_v1_workflows_runs__run_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    cancel_run_api_v1_workflows_runs__run_id__cancel_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RunDetail"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    resume_run_api_v1_workflows_runs__run_id__resume_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RunDetail"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_workflows_api_v1_workflows_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkflowList"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    create_workflow_api_v1_workflows_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkflowCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Workflow"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    get_workflow_api_v1_workflows__workflow_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                workflow_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Workflow"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    delete_workflow_api_v1_workflows__workflow_id__delete: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                workflow_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    update_workflow_api_v1_workflows__workflow_id__patch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                workflow_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkflowUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Workflow"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    list_workflow_runs_api_v1_workflows__workflow_id__runs_get: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path: {
                workflow_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RunList"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
    start_run_api_v1_workflows__workflow_id__runs_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                workflow_id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["RunCreate"] | null;
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RunDetail"];
                };
            };
            /** @description Missing, invalid or expired access token */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Not found (or owned by another user) */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Conflict (for example an outdated version) */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Validation error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Too many requests; retry after the Retry-After header */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            /** @description Internal error */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
        };
    };
}
