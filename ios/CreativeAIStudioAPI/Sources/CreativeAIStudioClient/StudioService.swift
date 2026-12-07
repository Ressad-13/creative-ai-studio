import CreativeAIStudioAPI
import Foundation
import OpenAPIRuntime

/// The application's API facade: generated client calls with errors mapped to APIError.
///
/// `client` must carry the AuthenticationMiddleware (APIClientFactory.authenticatedClient);
/// `publicClient` is used for sign-up and sign-in.
public struct StudioService: AccountsService, ProjectsService, MediaService, OperationsService {
    private let client: Client
    private let publicClient: Client
    private let tokens: any TokenStore

    public init(client: Client, publicClient: Client, tokens: any TokenStore) {
        self.client = client
        self.publicClient = publicClient
        self.tokens = tokens
    }

    /// Wires the default URLSession transport for a configuration.
    public init(configuration: APIConfiguration, tokens: any TokenStore, onSessionExpired: (@Sendable () async -> Void)? = nil) {
        self.init(
            client: APIClientFactory.authenticatedClient(
                configuration: configuration, tokens: tokens, onSessionExpired: onSessionExpired
            ),
            publicClient: APIClientFactory.publicClient(configuration: configuration),
            tokens: tokens
        )
    }

    // MARK: Accounts

    public func signUp(email: String, password: String, displayName: String) async throws -> Account {
        let output = try await publicClient.createAccountApiV1AccountsPost(
            body: .json(.init(email: email, password: password, displayName: displayName))
        )
        switch output {
        case .created(let created): _ = try created.body.json
        case .conflict(let r): throw APIError(status: 409, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
        return try await signIn(email: email, password: password)
    }

    public func signIn(email: String, password: String) async throws -> Account {
        let output = try await publicClient.signInApiV1AuthSessionsPost(
            body: .json(.init(email: email, password: password))
        )
        switch output {
        case .created(let created):
            let response = try created.body.json
            try await tokens.save(TokenPair(response))
            return response.account
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    /// Revokes the current session on the server, then forgets the tokens locally even
    /// when the server cannot be reached (the user asked to sign out).
    public func signOut() async throws {
        guard await tokens.load() != nil else { return }
        let output: Operations.SignOutApiV1AuthSessionsCurrentDelete.Output
        do {
            output = try await client.signOutApiV1AuthSessionsCurrentDelete()
        } catch {
            try await tokens.clear()
            throw error
        }
        try await tokens.clear()
        switch output {
        case .noContent, .unauthorized: return  // unauthorized: already signed out
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func currentAccount() async throws -> Account {
        switch try await client.getMeApiV1AccountsMeGet() {
        case .ok(let ok): return try ok.body.json
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    // MARK: Projects

    public func listProjects(limit: Int, cursor: String?) async throws -> Page<Project> {
        switch try await client.listProjectsApiV1ProjectsGet(query: .init(limit: limit, cursor: cursor)) {
        case .ok(let ok):
            let page = try ok.body.json
            return Page(items: page.items, nextCursor: page.nextCursor)
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func project(id: String) async throws -> Project {
        switch try await client.getProjectApiV1ProjectsProjectIdGet(path: .init(projectId: id)) {
        case .ok(let ok): return try ok.body.json
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func createProject(name: String, kind: ProjectKind) async throws -> Project {
        let body = Components.Schemas.ProjectCreate(
            name: name, kind: .init(rawValue: kind.rawValue) ?? .mixed
        )
        switch try await client.createProjectApiV1ProjectsPost(body: .json(body)) {
        case .created(let created): return try created.body.json
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func renameProject(id: String, name: String, version: Int) async throws -> Project {
        let output = try await client.updateProjectApiV1ProjectsProjectIdPatch(
            path: .init(projectId: id),
            headers: .init(ifMatch: String(version)),
            body: .json(.init(name: name))
        )
        switch output {
        case .ok(let ok): return try ok.body.json
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .conflict(let r): throw APIError(status: 409, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func trashProject(id: String, version: Int) async throws {
        let output = try await client.deleteProjectApiV1ProjectsProjectIdDelete(
            path: .init(projectId: id), headers: .init(ifMatch: String(version))
        )
        switch output {
        case .noContent: return
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .conflict(let r): throw APIError(status: 409, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    // MARK: Media

    public func listMedia(projectID: String?, limit: Int, cursor: String?) async throws -> Page<Media> {
        let output = try await client.listMediaApiV1MediaGet(
            query: .init(projectId: projectID, limit: limit, cursor: cursor)
        )
        switch output {
        case .ok(let ok):
            let page = try ok.body.json
            return Page(items: page.items, nextCursor: page.nextCursor)
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func createMedia(
        filename: String, contentType: String, sizeBytes: Int, checksumSHA256: String, projectID: String?
    ) async throws -> MediaUpload {
        let body = Components.Schemas.MediaCreate(
            filename: filename, contentType: contentType, sizeBytes: sizeBytes,
            checksumSha256: checksumSHA256, projectId: projectID
        )
        switch try await client.createMediaApiV1MediaPost(body: .json(body)) {
        case .created(let created):
            let response = try created.body.json
            return MediaUpload(media: response.media, target: response.upload)
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .contentTooLarge(let r): throw APIError(status: 413, response: try r.body.json)
        case .unsupportedMediaType(let r): throw APIError(status: 415, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func uploadState(mediaID: String) async throws -> UploadState {
        switch try await client.uploadStatusApiV1MediaMediaIdUploadStatusGet(path: .init(mediaId: mediaID)) {
        case .ok(let ok):
            let status = try ok.body.json
            return UploadState(receivedBytes: status.receivedBytes, sizeBytes: status.sizeBytes, target: status.upload)
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func uploadChunk(_ data: Data, range: ChunkRange, totalBytes: Int, to target: UploadTarget) async throws -> Int {
        guard let signed = SignedUploadURL(target.url) else {
            throw APIError(status: 0, code: "invalid_upload_url", message: "The upload URL is not valid.")
        }
        let output = try await client.uploadContentApiV1MediaMediaIdContentPut(
            path: .init(mediaId: signed.mediaID),
            query: .init(expires: signed.expires, signature: signed.signature),
            headers: .init(contentRange: range.contentRange(total: totalBytes)),
            body: .binary(HTTPBody(data))
        )
        switch output {
        case .ok(let ok): return try ok.body.json.receivedBytes
        case .badRequest(let r): throw APIError(status: 400, response: try r.body.json)
        case .forbidden(let r): throw APIError(status: 403, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .conflict(let r): throw APIError(status: 409, response: try r.body.json)
        case .contentTooLarge(let r): throw APIError(status: 413, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func completeUpload(mediaID: String) async throws -> (media: Media, jobID: String) {
        switch try await client.completeUploadApiV1MediaMediaIdCompletePost(path: .init(mediaId: mediaID)) {
        case .accepted(let accepted):
            let response = try accepted.body.json
            return (response.media, response.jobId)
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .conflict(let r): throw APIError(status: 409, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func job(id: String) async throws -> Job {
        switch try await client.getJobApiV1JobsJobIdGet(path: .init(jobId: id)) {
        case .ok(let ok): return try ok.body.json
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    // MARK: Operations and photo state

    public func appendOperation(
        projectID: String, type: String, parameters: Data, baseSequence: Int,
        clientOperationID: String, authorDevice: String?
    ) async throws -> ProjectOperation {
        let payload = try JSONDecoder().decode(
            Components.Schemas.ProjectOperationCreate.ParametersPayload.self, from: parameters
        )
        let output = try await client.appendOperationApiV1ProjectsProjectIdOperationsPost(
            path: .init(projectId: projectID),
            body: .json(.init(
                _type: type, parameters: payload, baseSequence: baseSequence,
                clientOperationId: clientOperationID, authorDevice: authorDevice
            ))
        )
        switch output {
        case .created(let created): return try created.body.json
        case .ok(let replayed): return try replayed.body.json  // client_operation_id already stored
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .conflict(let r): throw APIError(status: 409, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func undoOperation(
        projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?
    ) async throws -> ProjectOperation {
        let output = try await client.undoOperationApiV1ProjectsProjectIdOperationsUndoPost(
            path: .init(projectId: projectID),
            body: .json(.init(baseSequence: baseSequence, clientOperationId: clientOperationID, authorDevice: authorDevice))
        )
        switch output {
        case .created(let created): return try created.body.json
        case .ok(let replayed): return try replayed.body.json
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .conflict(let r): throw APIError(status: 409, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func redoOperation(
        projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?
    ) async throws -> ProjectOperation {
        let output = try await client.redoOperationApiV1ProjectsProjectIdOperationsRedoPost(
            path: .init(projectId: projectID),
            body: .json(.init(baseSequence: baseSequence, clientOperationId: clientOperationID, authorDevice: authorDevice))
        )
        switch output {
        case .created(let created): return try created.body.json
        case .ok(let replayed): return try replayed.body.json
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .conflict(let r): throw APIError(status: 409, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func photoState(projectID: String) async throws -> PhotoStateResponse {
        switch try await client.getPhotoStateApiV1ProjectsProjectIdPhotoStateGet(path: .init(projectId: projectID)) {
        case .ok(let ok): return try ok.body.json
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .conflict(let r): throw APIError(status: 409, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }
}
