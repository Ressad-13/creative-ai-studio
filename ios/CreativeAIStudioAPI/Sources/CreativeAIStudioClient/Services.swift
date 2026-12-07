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
