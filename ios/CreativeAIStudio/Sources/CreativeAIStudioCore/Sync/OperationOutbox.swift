import CreativeAIStudioClient
import Foundation

/// A studio edit that could not reach the server yet (offline, server error, rate limit),
/// kept with its client_operation_id so that sending it again can never store it twice:
/// the server returns the stored operation when the id is already known.
public struct PendingOperation: Codable, Equatable, Sendable, Identifiable {
    public var id: String { clientOperationID }
    public var clientOperationID: String
    public var projectID: String
    /// Namespaced type (photo.adjust, video.clip_trim...).
    public var type: String
    /// The parameters JSON object, exactly as it will be sent.
    public var parameters: Data
    /// The head the edit was made on; a sequence_conflict moves it to the server's head.
    public var baseSequence: Int
    public var authorDevice: String?
    public var enqueuedAt: Date

    public init(
        clientOperationID: String, projectID: String, type: String, parameters: Data, baseSequence: Int,
        authorDevice: String?, enqueuedAt: Date = Date()
    ) {
        self.clientOperationID = clientOperationID
        self.projectID = projectID
        self.type = type
        self.parameters = parameters
        self.baseSequence = baseSequence
        self.authorDevice = authorDevice
        self.enqueuedAt = enqueuedAt
    }
}

/// Where the outbox keeps its entries (a JSON file in Application Support on iOS).
public protocol OutboxStore: Sendable {
    func load() -> [PendingOperation]
    func save(_ items: [PendingOperation]) throws
}

/// The outbox file: survives the app being closed.
public struct FileOutboxStore: OutboxStore {
    public let file: URL

    public init(file: URL) { self.file = file }

    public func load() -> [PendingOperation] {
        (try? JSONDecoder().decode([PendingOperation].self, from: Data(contentsOf: file))) ?? []
    }

    public func save(_ items: [PendingOperation]) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(items).write(to: file, options: .atomic)
    }
}

/// An entry the server refused for good during a synchronization (the project was
/// deleted, the edit no longer applies...): it is removed from the outbox and reported.
public struct RejectedOperation: Equatable, Sendable {
    public var operation: PendingOperation
    public var message: UserMessage

    public init(operation: PendingOperation, message: UserMessage) {
        self.operation = operation
        self.message = message
    }
}

/// The outcome of `OperationOutbox.synchronize(projectID:)`.
public struct OutboxSyncResult: Equatable, Sendable {
    /// Entries the server stored (or had already stored), in order, with their sequence.
    public var sent: [(clientOperationID: String, sequence: Int)]
    /// Entries refused for good and removed.
    public var rejected: [RejectedOperation]
    /// Set when the synchronization stopped on a temporary failure; the entries from the
    /// failed one on are kept, in order, for the next attempt.
    public var stoppedBy: UserMessage?
    /// Entries still waiting after this attempt.
    public var remaining: Int

    public init(
        sent: [(clientOperationID: String, sequence: Int)] = [], rejected: [RejectedOperation] = [],
        stoppedBy: UserMessage? = nil, remaining: Int = 0
    ) {
        self.sent = sent
        self.rejected = rejected
        self.stoppedBy = stoppedBy
        self.remaining = remaining
    }

    public var isComplete: Bool { stoppedBy == nil && remaining == 0 }

    public static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.sent.map(\.clientOperationID) == rhs.sent.map(\.clientOperationID)
            && lhs.sent.map(\.sequence) == rhs.sent.map(\.sequence)
            && lhs.rejected == rhs.rejected && lhs.stoppedBy == rhs.stoppedBy && lhs.remaining == rhs.remaining
    }
}

/// Persistent queue of studio edits waiting for the server, shared by the photo, video
/// and audio studios (the same operation log as the web application).
///
/// Synchronization sends the entries of a project in order, each with its own
/// client_operation_id and base_sequence:
/// * 201/200 (stored, or already stored by an earlier attempt whose answer was lost):
///   removed; the next entry is based on the returned sequence.
/// * 409 sequence_conflict (another device edited meanwhile): studio operations carry
///   absolute values, so the same entry is sent again on the server's head (taken from
///   the error's head_sequence), at most `maxConflictRetries` times.
/// * Network failure, 5xx, 429, 401: stop; this entry and the following ones stay, in order.
/// * Any other refusal (422 invalid parameters or unknown type, 404 project or media gone,
///   409 project_in_trash, clip_not_found...): removed and reported as rejected, then
///   the next entry is tried.
public actor OperationOutbox {
    private let store: any OutboxStore
    private let operations: any OperationsService
    private var items: [PendingOperation]
    private var syncing: Set<String> = []
    public let maxConflictRetries: Int

    public init(store: any OutboxStore, operations: any OperationsService, maxConflictRetries: Int = 3) {
        self.store = store
        self.operations = operations
        self.items = store.load()
        self.maxConflictRetries = maxConflictRetries
    }

    public var all: [PendingOperation] { items }

    public func pending(projectID: String) -> [PendingOperation] { items.filter { $0.projectID == projectID } }

    public func count(projectID: String) -> Int { items.lazy.filter { $0.projectID == projectID }.count }

    /// The projects that have edits waiting (to synchronize at launch or when the network returns).
    public var projectIDs: [String] {
        var seen = Set<String>()
        return items.compactMap { seen.insert($0.projectID).inserted ? $0.projectID : nil }
    }

    /// Adds an edit at the end (an entry with the same client_operation_id is replaced in place).
    public func enqueue(_ operation: PendingOperation) throws {
        if let index = items.firstIndex(where: { $0.clientOperationID == operation.clientOperationID }) {
            items[index] = operation
        } else {
            items.append(operation)
        }
        try store.save(items)
    }

    /// Drops every waiting edit of a project (the user chose to discard them).
    public func discard(projectID: String) throws {
        items.removeAll { $0.projectID == projectID }
        try store.save(items)
    }

    /// Sends the project's waiting edits in order (see the type's documentation).
    /// Concurrent calls for the same project do not send twice: the second returns at once.
    public func synchronize(projectID: String) async -> OutboxSyncResult {
        guard !syncing.contains(projectID) else { return OutboxSyncResult(remaining: count(projectID: projectID)) }
        syncing.insert(projectID)
        defer { syncing.remove(projectID) }

        var result = OutboxSyncResult()
        var knownHead: Int?
        while let entry = items.first(where: { $0.projectID == projectID }) {
            var current = entry
            if let knownHead, knownHead > current.baseSequence { current.baseSequence = knownHead }
            var conflicts = 0
            var outcome: Outcome
            repeat {
                outcome = await send(current)
                if case .conflict(let head) = outcome {
                    conflicts += 1
                    current.baseSequence = head ?? current.baseSequence
                }
            } while outcome.isConflict && conflicts <= maxConflictRetries
            switch outcome {
            case .stored(let sequence):
                remove(entry.clientOperationID)
                knownHead = sequence
                result.sent.append((entry.clientOperationID, sequence))
            case .temporary(let message):
                if current.baseSequence != entry.baseSequence { replace(current) }
                result.stoppedBy = message
                result.remaining = count(projectID: projectID)
                return result
            case .conflict:
                // The server kept moving: leave it for a later attempt.
                replace(current)
                result.stoppedBy = UserMessage(
                    key: "sync.busy", text: "This project is being edited on another device. Your edits will be sent later."
                )
                result.remaining = count(projectID: projectID)
                return result
            case .refused(let message):
                remove(entry.clientOperationID)
                result.rejected.append(RejectedOperation(operation: entry, message: message))
            }
        }
        result.remaining = 0
        return result
    }

    private enum Outcome {
        case stored(Int)
        case conflict(head: Int?)
        case temporary(UserMessage)
        case refused(UserMessage)

        var isConflict: Bool { if case .conflict = self { true } else { false } }
    }

    private func send(_ entry: PendingOperation) async -> Outcome {
        do {
            let stored = try await operations.appendOperation(
                projectID: entry.projectID, type: entry.type, parameters: entry.parameters,
                baseSequence: entry.baseSequence, clientOperationID: entry.clientOperationID,
                authorDevice: entry.authorDevice
            )
            return .stored(stored.sequence)
        } catch let error as APIError where error.code == .sequenceConflict {
            return .conflict(head: error.headSequence)
        } catch {
            return Self.isTemporary(error) ? .temporary(UserMessage.from(error)) : .refused(UserMessage.from(error))
        }
    }

    private func remove(_ clientOperationID: String) {
        items.removeAll { $0.clientOperationID == clientOperationID }
        try? store.save(items)
    }

    private func replace(_ entry: PendingOperation) {
        guard let index = items.firstIndex(where: { $0.clientOperationID == entry.clientOperationID }) else { return }
        items[index] = entry
        try? store.save(items)
    }

    /// Network failures, server errors, rate limits and an ended session (the edits are
    /// sent after signing in again) may succeed later.
    public static func isTemporary(_ error: any Error) -> Bool {
        guard let error = error as? APIError else { return true }
        return error.status >= 500 || error.status == 429 || error.status == 401 || error.status == 0
    }
}
