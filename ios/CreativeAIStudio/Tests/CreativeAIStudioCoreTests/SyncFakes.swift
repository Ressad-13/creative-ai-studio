import CreativeAIStudioAPI
import CreativeAIStudioClient
import CreativeAIStudioCore
import Foundation

/// An in-memory operation log with the server's rules (backend/app/services/operations.py):
/// base_sequence must equal the head (409 sequence_conflict with head_sequence),
/// client_operation_id is idempotent (200 with the stored operation), photo.* parameters
/// are validated (422), a trashed project refuses edits (409 project_in_trash). It also
/// serves the photo state and the operation list, so the editor, the outbox and the
/// history read the same log.
actor FakeOperationLogServer: OperationsService, OperationHistoryService {
    struct Entry {
        var sequence: Int
        var type: String
        var parameters: Data
        var clientOperationID: String
        var authorDevice: String?
    }

    var log: [Entry] = []
    var reachable = true
    var trashed = false
    /// When true, the next append is stored but its answer is lost (network cut).
    var loseNextAnswer = false
    /// Every append request received: (type, base_sequence, client_operation_id).
    var requests: [(type: String, base: Int, id: String)] = []
    /// The number of further edits another device makes just before each append (to
    /// produce repeated conflicts).
    var competingEditsPerAppend = 0

    var head: Int { log.last?.sequence ?? 0 }

    func setReachable(_ value: Bool) { reachable = value }
    func setTrashed(_ value: Bool) { trashed = value }
    func setLoseNextAnswer() { loseNextAnswer = true }
    func setCompetingEdits(_ count: Int) { competingEditsPerAppend = count }

    func editFromAnotherDevice(_ operation: PhotoOperation) throws {
        log.append(Entry(
            sequence: head + 1, type: operation.type, parameters: try operation.parametersJSON(),
            clientOperationID: UUID().uuidString.lowercased(), authorDevice: "Other device"
        ))
    }

    func snapshot(_ projectID: String) throws -> PhotoStateSnapshot {
        guard reachable else { throw URLError(.notConnectedToInternet) }
        var state = PhotoEditState.neutral
        var applied: [Int] = []
        for entry in log {
            if let operation = PhotoOperation(type: entry.type, parametersJSON: entry.parameters) {
                state = state.applying(operation)
                applied.append(entry.sequence)
            }
        }
        return PhotoStateSnapshot(projectID: projectID, headSequence: head, state: state, appliedSequences: applied)
    }

    func appendOperation(
        projectID: String, type: String, parameters: Data, baseSequence: Int, clientOperationID: String, authorDevice: String?
    ) throws -> ProjectOperation {
        requests.append((type, baseSequence, clientOperationID))
        guard reachable else { throw URLError(.notConnectedToInternet) }
        if let stored = log.first(where: { $0.clientOperationID == clientOperationID }) {
            return try operation(stored, projectID: projectID)  // 200: replay
        }
        if trashed { throw APIError(status: 409, code: .projectInTrash, message: "The project is in the trash.") }
        for _ in 0..<competingEditsPerAppend { try editFromAnotherDevice(.adjust([.tint: Double(head % 50)])) }
        guard baseSequence == head else {
            throw APIError(status: 409, code: .sequenceConflict, message: "Newer operations.", headSequence: head)
        }
        guard PhotoOperation(type: type, parametersJSON: parameters) != nil else {
            throw APIError(status: 422, code: .invalidOperationParameters, message: "Invalid parameters.")
        }
        let entry = Entry(
            sequence: head + 1, type: type, parameters: parameters, clientOperationID: clientOperationID,
            authorDevice: authorDevice
        )
        log.append(entry)
        if loseNextAnswer {
            loseNextAnswer = false
            throw URLError(.networkConnectionLost)
        }
        return try operation(entry, projectID: projectID)
    }

    func undoOperation(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) throws -> ProjectOperation {
        throw APIError(status: 409, code: .nothingToUndo, message: "Nothing to undo.")
    }

    func redoOperation(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) throws -> ProjectOperation {
        throw APIError(status: 409, code: .nothingToRedo, message: "Nothing to redo.")
    }

    func photoState(projectID: String) throws -> PhotoStateResponse {
        throw APIError(status: 500, code: .internalError, message: "Not used: the tests read snapshot(_:).")
    }

    func listOperations(projectID: String, afterSequence: Int, limit: Int, cursor: String?) throws -> Page<HistoryEntry> {
        guard reachable else { throw URLError(.notConnectedToInternet) }
        let after = cursor.flatMap(Int.init) ?? afterSequence
        let items = log.filter { $0.sequence > after }.prefix(limit).map {
            HistoryEntry(
                sequence: $0.sequence, type: $0.type, parameters: $0.parameters, clientOperationID: $0.clientOperationID,
                authorDevice: $0.authorDevice, createdAt: Date(timeIntervalSince1970: Double($0.sequence))
            )
        }
        let more = log.contains { $0.sequence > (items.last?.sequence ?? Int.max) }
        return Page(items: Array(items), nextCursor: more ? items.last.map { String($0.sequence) } : nil)
    }

    /// Appends a server-written entry (undo/redo) directly.
    func appendRevert(to target: Int) {
        log.append(Entry(
            sequence: head + 1, type: "history.revert", parameters: Data("{\"to_sequence\":\(target)}".utf8),
            clientOperationID: UUID().uuidString.lowercased(), authorDevice: nil
        ))
    }

    private func operation(_ entry: Entry, projectID: String) throws -> ProjectOperation {
        ProjectOperation(
            id: UUID().uuidString.lowercased(), projectId: projectID, sequence: entry.sequence, _type: entry.type,
            parameters: try JSONDecoder().decode(Components.Schemas.ProjectOperation.ParametersPayload.self, from: entry.parameters),
            clientOperationId: entry.clientOperationID, authorDevice: entry.authorDevice, createdAt: Date()
        )
    }
}

/// An outbox store in memory, counting saves.
final class MemoryOutboxStore: OutboxStore, @unchecked Sendable {
    var items: [PendingOperation] = []
    func load() -> [PendingOperation] { items }
    func save(_ items: [PendingOperation]) { self.items = items }
}

/// A photo editor (shared operation-log editor) over the fake server, with an outbox.
@MainActor
func makeSyncedEditor(
    server: FakeOperationLogServer, outbox: OperationOutbox?, projectID: String = "p1"
) -> OperationLogEditor<PhotoEditState> {
    let backend = APIOperationLog<PhotoEditState>(operations: server) { id in try await server.snapshot(id) }
    return OperationLogEditor(projectID: projectID, backend: backend, authorDevice: "iPhone", outbox: outbox)
}

/// Export encoder fake: "encodes" the plan's description; HEIC can be switched off.
struct FakeExportEncoder: PhotoExportEncoder {
    struct Image: Sendable, Equatable {
        var width: Int
        var height: Int
    }

    var heicSupported = true
    var failing = false

    func supports(_ format: PhotoExportFormat) -> Bool { format != .heic || heicSupported }

    func encode(_ image: Image, plan: PhotoRenderPlan, settings: PhotoExportSettings) async throws -> EncodedPhoto {
        if failing { throw PhotoExportError.encodingFailed }
        let size = settings.outputSize(width: image.width, height: image.height)
        return EncodedPhoto(data: Data("\(settings.format.rawValue) \(size.width)x\(size.height)".utf8), pixelWidth: size.width, pixelHeight: size.height)
    }
}

actor FakePhotoLibrary: PhotoLibrarySaving {
    var saved: [Data] = []
    var denied = false

    func setDenied(_ value: Bool) { denied = value }

    func save(fileAt url: URL) throws {
        if denied { throw PhotoExportError.photoLibraryDenied }
        saved.append(try Data(contentsOf: url))
    }
}

/// A projects service that always fails (offline).
struct OfflineProjects: ProjectsService {
    func listProjects(limit: Int, cursor: String?) throws -> Page<Project> { throw URLError(.notConnectedToInternet) }
    func project(id: String) throws -> Project { throw URLError(.notConnectedToInternet) }
    func createProject(name: String, kind: ProjectKind) throws -> Project { throw URLError(.notConnectedToInternet) }
    func renameProject(id: String, name: String, version: Int) throws -> Project { throw URLError(.notConnectedToInternet) }
    func trashProject(id: String, version: Int) throws { throw URLError(.notConnectedToInternet) }
}

func temporaryDirectory() -> URL {
    FileManager.default.temporaryDirectory.appendingPathComponent("cas-tests-\(UUID().uuidString)", isDirectory: true)
}
