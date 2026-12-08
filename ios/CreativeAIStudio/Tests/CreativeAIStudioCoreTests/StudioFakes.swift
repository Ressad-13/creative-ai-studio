import CreativeAIStudioAPI
import CreativeAIStudioClient
import CreativeAIStudioCore
import Foundation

/// In-memory operation log for any studio, with the server's rules: base_sequence must
/// equal the head (409 sequence_conflict), client_operation_id is idempotent (the stored
/// sequence is returned), the parameters are validated (422), an operation that does not
/// apply to the state at the head is refused (422 with the code of the refusal), undo
/// and redo append to the log (409 nothing_to_undo / nothing_to_redo), a new edit clears redo.
actor FakeLogBackend<State: EditableState>: OperationLogBackend {
    struct Call: Equatable {
        var kind: String
        var baseSequence: Int
        var clientOperationID: String
    }

    var head = 0
    var effective: [(sequence: Int, operation: State.Operation)] = []
    var redoStack: [(sequence: Int, operation: State.Operation)] = []
    var stored: [String: Int] = [:]
    var calls: [Call] = []
    var failure: (any Error)?
    var loseNextAnswer = false

    func setFailure(_ error: (any Error)?) { failure = error }
    func setLoseNextAnswer() { loseNextAnswer = true }

    var state: State { effective.reduce(State.empty) { $0.applying($1.operation) } }

    /// Another device appends an edit.
    func editFromAnotherDevice(_ operation: State.Operation) {
        head += 1
        effective.append((head, operation))
        redoStack = []
    }

    func snapshot(projectID: String) -> StateSnapshot<State> {
        StateSnapshot(projectID: projectID, headSequence: head, state: state, appliedSequences: effective.map(\.sequence))
    }

    func append(
        _ operation: State.Operation, projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?
    ) throws -> Int {
        calls.append(Call(kind: operation.type, baseSequence: baseSequence, clientOperationID: clientOperationID))
        if let failure {
            self.failure = nil
            throw failure
        }
        if let sequence = stored[clientOperationID] { return sequence }
        guard baseSequence == head else {
            throw APIError(status: 409, code: .sequenceConflict, message: "Newer operations.", headSequence: head)
        }
        guard operation.isValid else {
            throw APIError(status: 422, code: .invalidOperationParameters, message: "Invalid parameters.")
        }
        if let refusal = state.refusal(of: operation) {
            throw APIError(status: 422, code: APIErrorCode(rawValue: String(refusal.key.split(separator: ".").last!)), message: refusal.text)
        }
        head += 1
        effective.append((head, operation))
        redoStack = []
        stored[clientOperationID] = head
        if loseNextAnswer {
            loseNextAnswer = false
            throw URLError(.networkConnectionLost)
        }
        return head
    }

    func undo(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) throws -> Int {
        calls.append(Call(kind: "undo", baseSequence: baseSequence, clientOperationID: clientOperationID))
        guard baseSequence == head else { throw APIError(status: 409, code: .sequenceConflict, message: "", headSequence: head) }
        guard let last = effective.popLast() else {
            throw APIError(status: 409, code: .nothingToUndo, message: "The project has no edit left to undo.")
        }
        redoStack.append(last)
        head += 1
        return head
    }

    func redo(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) throws -> Int {
        calls.append(Call(kind: "redo", baseSequence: baseSequence, clientOperationID: clientOperationID))
        guard baseSequence == head else { throw APIError(status: 409, code: .sequenceConflict, message: "", headSequence: head) }
        guard let next = redoStack.popLast() else {
            throw APIError(status: 409, code: .nothingToRedo, message: "There is nothing to redo.")
        }
        effective.append(next)
        head += 1
        return head
    }
}

/// Samples of the API package captured from the real backend, decoded with the client's types.
enum StudioSamples {
    static func decode<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { _ in Date() }  // dates are not under test here
        return try decoder.decode(type, from: PhotoSamples.data(name))
    }

    /// The parameters of a captured ProjectOperation, as a JSON object.
    static func parameters(_ name: String) throws -> [String: Any] {
        let object = try JSONSerialization.jsonObject(with: PhotoSamples.data(name)) as? [String: Any]
        return object?["parameters"] as? [String: Any] ?? [:]
    }
}

/// Media download backend in memory: records, signed links, files.
actor FakeDownloads: MediaDownloadService {
    var records: [String: Media] = [:]
    var files: [String: Data] = [:]
    var downloads = 0
    var corruptNextDownload = false

    func add(_ data: Data, contentType: String, status: MediaStatus = .ready) -> String {
        let id = UUID().uuidString.lowercased()
        records[id] = Media(
            id: id, projectId: nil, filename: "photo", contentType: contentType, sizeBytes: data.count,
            checksumSha256: SHA256Hasher.hex(of: data), status: status, receivedBytes: data.count, width: nil,
            height: nil, durationMs: nil, thumbnailAvailable: false, createdAt: Date(), updatedAt: Date(), version: 1,
            preview: .init(status: .unavailable, reason: contentType == "image/heic" ? .heic : nil)
        )
        files[id] = data
        return id
    }

    func setCorruptNextDownload() { corruptNextDownload = true }

    func media(id: String) throws -> Media {
        guard let record = records[id] else { throw APIError(status: 404, code: .notFound, message: "Not found.") }
        return record
    }

    func downloadLink(mediaID: String) throws -> SignedLink {
        guard records[mediaID]?.status == .ready else { throw APIError(status: 409, code: .mediaNotReady, message: "") }
        return SignedLink(url: "http://h/api/v1/media/\(mediaID)/file?expires=1&signature=s", expiresAt: Date())
    }

    func download(_ link: SignedLink, maxBytes: Int) throws -> Data {
        downloads += 1
        let id = SignedFileURL(link.url)!.mediaID
        var data = files[id] ?? Data()
        if corruptNextDownload {
            corruptNextDownload = false
            data.append(0)
        }
        guard data.count <= maxBytes else { throw APIError(status: 0, code: .fileTooLarge, message: "") }
        return data
    }
}

/// A decoder of "FAKEIMG <width>x<height>" files for image/png and image/heic.
struct FakePhotoDecoder: PhotoDecoder {
    struct Image: Equatable, Sendable {
        var width: Int
        var height: Int
    }

    func canDecode(contentType: String) -> Bool { ["image/png", "image/heic"].contains(contentType) }

    func decode(_ data: Data, contentType: String) throws -> Image {
        let text = String(decoding: data, as: UTF8.self)
        guard text.hasPrefix("FAKEIMG "),
            case let parts = text.dropFirst(8).split(separator: "x").compactMap({ Int($0) }), parts.count == 2
        else { throw PhotoDecodingError.unsupportedFormat }
        return Image(width: parts[0], height: parts[1])
    }
}

actor MemoryCache: MediaFileCache {
    var items: [String: Data] = [:]
    func data(forKey key: String) -> Data? { items[key] }
    func store(_ data: Data, forKey key: String) { items[key] = data }
    func damageAll() { for key in items.keys { items[key]?.append(1) } }
}

/// Generation backend with the server's rules: no engine by default (503), idempotency keys.
actor FakeGenerations: GenerationsService {
    var kinds: [GenerationKind] = []
    var items: [Generation] = []
    var byKey: [String: String] = [:]
    var createCalls: [String] = []
    var loseNextAnswer = false

    func configureEngine(_ kinds: [GenerationKind]) { self.kinds = kinds }
    func setLoseNextAnswer() { loseNextAnswer = true }
    func finish(_ id: String) {
        if let i = items.firstIndex(where: { $0.id == id }) {
            items[i].status = .succeeded
            items[i].progress = 100
        }
    }

    func generationCapabilities() -> GenerationCapabilities {
        GenerationCapabilities(
            availableKinds: kinds.compactMap { .init(rawValue: $0.rawValue) },
            engines: kinds.isEmpty ? [] : [.init(name: "local", kinds: kinds.compactMap { .init(rawValue: $0.rawValue) })]
        )
    }

    func listGenerations(projectID: String?, limit: Int, cursor: String?) -> Page<Generation> {
        Page(items: items, nextCursor: nil)
    }

    func generation(id: String) throws -> Generation {
        guard let item = items.first(where: { $0.id == id }) else { throw APIError(status: 404, code: .notFound, message: "") }
        return item
    }

    func createGeneration(_ request: GenerationRequest, idempotencyKey: String) throws -> Generation {
        createCalls.append(idempotencyKey)
        guard !kinds.isEmpty else {
            throw APIError(status: 503, code: .generationEngineUnavailable, message: "No generation engine is configured on this server.")
        }
        if let id = byKey[idempotencyKey] { return try generation(id: id) }
        let (kind, prompt): (Generation.KindPayload, String) = switch request {
        case .image(let image): (.image, image.prompt)
        case .video(let video): (.video, video.prompt)
        }
        let item = Generation(
            id: UUID().uuidString.lowercased(), kind: kind, prompt: prompt, parameters: .init(), inputMediaIds: [],
            projectId: nil, engine: "local", status: .queued, progress: 0, resultMediaId: nil, error: nil,
            jobId: UUID().uuidString.lowercased(), createdAt: Date(), updatedAt: Date()
        )
        items.insert(item, at: 0)
        byKey[idempotencyKey] = item.id
        if loseNextAnswer {
            loseNextAnswer = false
            throw URLError(.networkConnectionLost)
        }
        return item
    }

    func cancelGeneration(id: String) throws -> Generation {
        guard let i = items.firstIndex(where: { $0.id == id }) else { throw APIError(status: 404, code: .notFound, message: "") }
        guard items[i].status == .queued || items[i].status == .running else {
            throw APIError(status: 409, code: .generationNotCancellable, message: "The generation is already finished.")
        }
        items[i].status = .cancelled
        return items[i]
    }
}

/// Account recovery backend: one valid reset token and one valid verification token.
actor FakeRecovery: AccountRecoveryService {
    var resetRequests: [String] = []
    var newPassword: String?
    var verified = false
    var resent = 0

    func requestPasswordReset(email: String) { resetRequests.append(email) }

    func confirmPasswordReset(token: String, newPassword: String) throws {
        guard token == "reset-token" else {
            throw APIError(status: 400, code: .invalidToken, message: "The link is invalid or has expired.")
        }
        self.newPassword = newPassword
    }

    func resendVerificationEmail() { resent += 1 }

    func confirmEmail(token: String) throws {
        guard token == "verify-token" else {
            throw APIError(status: 400, code: .invalidToken, message: "The link is invalid or has expired.")
        }
        verified = true
    }
}

final class MemoryNavigationStore: NavigationStateStore, @unchecked Sendable {
    var data: Data?
    func load() -> Data? { data }
    func save(_ data: Data) { self.data = data }
}
