import Foundation

/// Account and session operations used by the application.
public protocol AccountsService: Sendable {
    func signUp(email: String, password: String, displayName: String) async throws -> Account
    func signIn(email: String, password: String) async throws -> Account
    func signOut() async throws
    func currentAccount() async throws -> Account
}

/// Project operations used by the application.
public protocol ProjectsService: Sendable {
    func listProjects(limit: Int, cursor: String?) async throws -> Page<Project>
    func project(id: String) async throws -> Project
    func createProject(name: String, kind: ProjectKind) async throws -> Project
    /// Renames with If-Match: throws APIError version_conflict when `version` is outdated.
    func renameProject(id: String, name: String, version: Int) async throws -> Project
    /// Moves the project to the trash (If-Match: version).
    func trashProject(id: String, version: Int) async throws
}

/// Media library operations used by the application.
public protocol MediaService: Sendable {
    func listMedia(projectID: String?, limit: Int, cursor: String?) async throws -> Page<Media>
    func createMedia(
        filename: String, contentType: String, sizeBytes: Int, checksumSHA256: String, projectID: String?
    ) async throws -> MediaUpload
    func uploadState(mediaID: String) async throws -> UploadState
    /// Sends one chunk to the signed target; returns the server's received_bytes.
    func uploadChunk(_ data: Data, range: ChunkRange, totalBytes: Int, to target: UploadTarget) async throws -> Int
    /// Confirms a fully uploaded media; returns the processing job id.
    func completeUpload(mediaID: String) async throws -> (media: Media, jobID: String)
    func job(id: String) async throws -> Job
}

/// The non-destructive operation log of a project and the photo state derived from it.
public protocol OperationsService: Sendable {
    /// Appends an operation at `baseSequence` (409 sequence_conflict otherwise, with the
    /// current head in APIError.headSequence). `parameters` is a UTF-8 JSON object.
    /// Re-sending a `clientOperationID` returns the stored operation (200) instead of a copy.
    func appendOperation(
        projectID: String, type: String, parameters: Data, baseSequence: Int,
        clientOperationID: String, authorDevice: String?
    ) async throws -> ProjectOperation
    /// Appends a history.revert to the state before the last effective edit (409 nothing_to_undo).
    func undoOperation(
        projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?
    ) async throws -> ProjectOperation
    /// Appends a history.revert to the last undone state (409 nothing_to_redo).
    func redoOperation(
        projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?
    ) async throws -> ProjectOperation
    /// GET /api/v1/projects/{id}/photo-state (409 not_a_photo_project for other kinds).
    func photoState(projectID: String) async throws -> PhotoStateResponse
}

/// Password reset and e-mail verification (public endpoints, except the resend).
public protocol AccountRecoveryService: Sendable {
    /// POST /api/v1/auth/password-reset: always accepted (202), whether the address exists or not.
    func requestPasswordReset(email: String) async throws
    /// POST /api/v1/auth/password-reset/confirm with the token received by e-mail (400 invalid_token).
    func confirmPasswordReset(token: String, newPassword: String) async throws
    /// POST /api/v1/accounts/me/verification-email (signed in).
    func resendVerificationEmail() async throws
    /// POST /api/v1/accounts/email-verification with the token received by e-mail.
    func confirmEmail(token: String) async throws
}

/// The original file of a media, through a short-lived signed link.
public protocol MediaDownloadService: Sendable {
    /// GET /api/v1/media/{id}: the media record (type, size, checksum, preview status).
    func media(id: String) async throws -> Media
    /// GET /api/v1/media/{id}/download (409 media_not_ready before processing).
    func downloadLink(mediaID: String) async throws -> SignedLink
    /// Downloads the file a signed link points to, refusing more than `maxBytes`.
    func download(_ link: SignedLink, maxBytes: Int) async throws -> Data
}

/// The video and audio states replayed from the operation log, and the operation catalog.
public protocol StudioStatesService: Sendable {
    /// GET /api/v1/projects/{id}/video-state (409 not_a_video_project unless video or mixed).
    func videoState(projectID: String) async throws -> VideoStateResponse
    /// GET /api/v1/projects/{id}/audio-state (409 not_an_audio_project unless audio or mixed).
    func audioState(projectID: String) async throws -> AudioStateResponse
    /// GET /api/v1/projects/operation-types.
    func operationCatalog() async throws -> OperationCatalog
}

/// AI generation (no engine is configured by default: capabilities are then empty).
public protocol GenerationsService: Sendable {
    func generationCapabilities() async throws -> GenerationCapabilities
    func listGenerations(projectID: String?, limit: Int, cursor: String?) async throws -> Page<Generation>
    func generation(id: String) async throws -> Generation
    /// 503 generation_engine_unavailable without an engine; the same idempotency key
    /// returns the stored generation (200) instead of a second one.
    func createGeneration(_ request: GenerationRequest, idempotencyKey: String) async throws -> Generation
    /// 409 generation_not_cancellable once finished.
    func cancelGeneration(id: String) async throws -> Generation
}
