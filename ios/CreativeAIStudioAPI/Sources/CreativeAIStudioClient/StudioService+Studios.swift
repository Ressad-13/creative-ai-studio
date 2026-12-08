import CreativeAIStudioAPI
import Foundation
import OpenAPIRuntime

// Account recovery, media download, video/audio states, operation catalog and generation.
extension StudioService: AccountRecoveryService, MediaDownloadService, StudioStatesService, GenerationsService {
    // MARK: Account recovery

    public func requestPasswordReset(email: String) async throws {
        switch try await publicClient.requestPasswordResetApiV1AuthPasswordResetPost(body: .json(.init(email: email))) {
        case .accepted: return
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func confirmPasswordReset(token: String, newPassword: String) async throws {
        let output = try await publicClient.confirmPasswordResetApiV1AuthPasswordResetConfirmPost(
            body: .json(.init(token: token, newPassword: newPassword))
        )
        switch output {
        case .noContent: return
        case .badRequest(let r): throw APIError(status: 400, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func resendVerificationEmail() async throws {
        switch try await client.resendVerificationEmailApiV1AccountsMeVerificationEmailPost() {
        case .noContent: return
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func confirmEmail(token: String) async throws {
        switch try await publicClient.confirmEmailApiV1AccountsEmailVerificationPost(body: .json(.init(token: token))) {
        case .noContent: return
        case .badRequest(let r): throw APIError(status: 400, response: try r.body.json)
        case .conflict(let r): throw APIError(status: 409, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    // MARK: Media download

    public func media(id: String) async throws -> Media {
        switch try await client.getMediaApiV1MediaMediaIdGet(path: .init(mediaId: id)) {
        case .ok(let ok): return try ok.body.json
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func downloadLink(mediaID: String) async throws -> SignedLink {
        switch try await client.downloadLinkApiV1MediaMediaIdDownloadGet(path: .init(mediaId: mediaID)) {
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

    /// The signed link is public (no bearer token): its signature is the authorization.
    public func download(_ link: SignedLink, maxBytes: Int) async throws -> Data {
        guard let signed = SignedFileURL(link.url) else {
            throw APIError(status: 0, code: "invalid_download_url", message: "The download link is not valid.")
        }
        let output = try await publicClient.mediaFileApiV1MediaMediaIdFileGet(
            path: .init(mediaId: signed.mediaID),
            query: .init(expires: signed.expires, signature: signed.signature)
        )
        let body: HTTPBody
        switch output {
        case .ok(let ok): body = try ok.body.binary
        case .partialContent(let partial): body = try partial.body.binary
        case .forbidden(let r): throw APIError(status: 403, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .conflict(let r): throw APIError(status: 409, response: try r.body.json)
        case .rangeNotSatisfiable(let r): throw APIError(status: 416, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
        let tooLarge = APIError(status: 0, code: .fileTooLarge, message: "The file is too large to open on this device.")
        if case .known(let length) = body.length, length > Int64(maxBytes) { throw tooLarge }
        do {
            return try await Data(collecting: body, upTo: maxBytes)
        } catch let error as URLError {
            throw error
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw tooLarge  // the runtime's limit error (its type is not public)
        }
    }

    // MARK: Video and audio states, operation catalog

    public func videoState(projectID: String) async throws -> VideoStateResponse {
        switch try await client.getVideoStateApiV1ProjectsProjectIdVideoStateGet(path: .init(projectId: projectID)) {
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

    public func audioState(projectID: String) async throws -> AudioStateResponse {
        switch try await client.getAudioStateApiV1ProjectsProjectIdAudioStateGet(path: .init(projectId: projectID)) {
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

    public func operationCatalog() async throws -> OperationCatalog {
        switch try await client.getOperationCatalogApiV1ProjectsOperationTypesGet() {
        case .ok(let ok): return try ok.body.json
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    // MARK: Generation

    public func generationCapabilities() async throws -> GenerationCapabilities {
        switch try await client.listEnginesApiV1GenerationsEnginesGet() {
        case .ok(let ok): return try ok.body.json
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func listGenerations(projectID: String?, limit: Int, cursor: String?) async throws -> Page<Generation> {
        let output = try await client.listGenerationsApiV1GenerationsGet(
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

    public func generation(id: String) async throws -> Generation {
        switch try await client.getGenerationApiV1GenerationsGenerationIdGet(path: .init(generationId: id)) {
        case .ok(let ok): return try ok.body.json
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func createGeneration(_ request: GenerationRequest, idempotencyKey: String) async throws -> Generation {
        let output = try await client.createGenerationApiV1GenerationsPost(
            headers: .init(idempotencyKey: idempotencyKey), body: .json(request)
        )
        switch output {
        case .created(let created): return try created.body.json
        case .ok(let replayed): return try replayed.body.json  // same idempotency key
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .conflict(let r): throw APIError(status: 409, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .serviceUnavailable(let r): throw APIError(status: 503, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }

    public func cancelGeneration(id: String) async throws -> Generation {
        switch try await client.cancelGenerationApiV1GenerationsGenerationIdCancelPost(path: .init(generationId: id)) {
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

/// The parts of a signed original-file URL ({base}/api/v1/media/{id}/file?expires=&signature=).
public struct SignedFileURL: Sendable, Equatable {
    public var mediaID: String
    public var expires: String
    public var signature: String

    public init?(_ string: String) {
        guard let components = URLComponents(string: string) else { return nil }
        let parts = components.path.split(separator: "/")
        guard parts.count >= 3, parts.last == "file", parts[parts.count - 3] == "media" else { return nil }
        let items = components.queryItems ?? []
        guard let expires = items.first(where: { $0.name == "expires" })?.value,
            let signature = items.first(where: { $0.name == "signature" })?.value
        else { return nil }
        self.mediaID = String(parts[parts.count - 2])
        self.expires = expires
        self.signature = signature
    }
}
