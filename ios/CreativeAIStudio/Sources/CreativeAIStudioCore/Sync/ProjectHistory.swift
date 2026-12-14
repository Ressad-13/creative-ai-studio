import CreativeAIStudioAPI
import CreativeAIStudioClient
import Foundation
import Observation

/// One entry of a project's operation log (GET /api/v1/projects/{id}/operations), the
/// same log the web application reads.
public struct HistoryEntry: Identifiable, Equatable, Sendable {
    public var id: Int { sequence }
    public var sequence: Int
    public var type: String
    /// The parameters JSON object as stored.
    public var parameters: Data
    public var clientOperationID: String
    public var authorDevice: String?
    public var createdAt: Date

    public init(
        sequence: Int, type: String, parameters: Data, clientOperationID: String, authorDevice: String?, createdAt: Date
    ) {
        self.sequence = sequence
        self.type = type
        self.parameters = parameters
        self.clientOperationID = clientOperationID
        self.authorDevice = authorDevice
        self.createdAt = createdAt
    }

    public init(_ operation: ProjectOperation) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        self.init(
            sequence: operation.sequence, type: operation._type, parameters: try encoder.encode(operation.parameters),
            clientOperationID: operation.clientOperationId, authorDevice: operation.authorDevice,
            createdAt: operation.createdAt
        )
    }

    /// "photo", "video", "audio", "history"...
    public var namespace: String { String(type.prefix { $0 != "." }) }

    /// True for the server's undo, redo and version restore entries.
    public var isRevert: Bool { type == "history.revert" }

    /// For a history.revert: the sequence whose state it restores (0: the empty project).
    public var revertTarget: Int? {
        guard isRevert, let object = try? JSONSerialization.jsonObject(with: parameters) as? [String: Any] else {
            return nil
        }
        return (object["to_sequence"] as? NSNumber)?.intValue
    }

    /// A short English description for the history list and VoiceOver.
    public var summary: String {
        if isRevert {
            return revertTarget.map { $0 == 0 ? "Back to the original" : "Back to step \($0)" } ?? "Undo or redo"
        }
        if let photo = PhotoOperation(type: type, parametersJSON: parameters) { return photo.summary }
        let name = type.drop { $0 != "." }.dropFirst().replacingOccurrences(of: "_", with: " ")
        guard let first = name.first else { return type }
        return first.uppercased() + name.dropFirst()
    }
}

extension PhotoOperation {
    /// "Exposure +0.7 EV, Contrast +12", "Crop 4:3", "Rotate 90°"...
    public var summary: String {
        switch self {
        case .source: return "Source image"
        case .adjust(let values):
            return PhotoEditState.Adjustments.Field.allCases.compactMap { field in
                values[field].map { "\(field.title) \(field.formatted($0))" }
            }.joined(separator: ", ")
        case .crop(let crop):
            if crop.isFull { return "Crop removed" }
            return crop.aspectRatio.map { "Crop \($0)" } ?? "Crop"
        case .rotate(let quarterTurns, let angle):
            var parts: [String] = []
            if let quarterTurns { parts.append("Rotate \(quarterTurns * 90)°") }
            if let angle { parts.append("Straighten \(String(format: "%.1f", locale: Locale(identifier: "en_US_POSIX"), angle))°") }
            return parts.joined(separator: ", ")
        case .flip(let horizontal, let vertical):
            var parts: [String] = []
            if let horizontal { parts.append(horizontal ? "Flip horizontal" : "Unflip horizontal") }
            if let vertical { parts.append(vertical ? "Flip vertical" : "Unflip vertical") }
            return parts.joined(separator: ", ")
        }
    }
}

/// Reads a project's operation log.
public protocol OperationHistoryService: Sendable {
    /// Operations with a sequence above `afterSequence`, in order (cursor pagination).
    func listOperations(projectID: String, afterSequence: Int, limit: Int, cursor: String?) async throws -> Page<HistoryEntry>
}

/// The operation log through the API. Give it the same authenticated client as
/// StudioService, so both share one token refresh.
public struct APIOperationHistory: OperationHistoryService {
    private let client: Client

    public init(client: Client) { self.client = client }

    public func listOperations(projectID: String, afterSequence: Int, limit: Int, cursor: String?) async throws -> Page<HistoryEntry> {
        let output = try await client.listOperationsApiV1ProjectsProjectIdOperationsGet(
            path: .init(projectId: projectID),
            query: .init(afterSequence: afterSequence, limit: limit, cursor: cursor)
        )
        switch output {
        case .ok(let ok):
            let page = try ok.body.json
            return Page(items: try page.items.map(HistoryEntry.init), nextCursor: page.nextCursor)
        case .unauthorized(let r): throw APIError(status: 401, response: try r.body.json)
        case .notFound(let r): throw APIError(status: 404, response: try r.body.json)
        case .tooManyRequests(let r): throw APIError(status: 429, response: try r.body.json)
        case .unprocessableContent(let r): throw APIError(status: 422, response: try r.body.json)
        case .internalServerError(let r): throw APIError(status: 500, response: try r.body.json)
        case .undocumented(let status, let payload): throw await APIError(status: status, payload: payload)
        }
    }
}

/// The history panel of a studio: the project's whole operation log, newest first, read
/// incrementally (only the operations after the last one known are fetched again).
@Observable @MainActor
public final class ProjectHistoryModel {
    public let projectID: String
    /// Every entry, in log order.
    public private(set) var entries: [HistoryEntry] = []
    /// Sequences of the effective operations at the head (from the studio state's
    /// applied and ignored sequences); nil while unknown.
    public private(set) var effectiveSequences: Set<Int>?
    public private(set) var phase: ContentPhase = .idle
    public var message: UserMessage?

    private let service: any OperationHistoryService
    private let pageSize: Int

    public init(projectID: String, service: any OperationHistoryService, pageSize: Int = 200) {
        self.projectID = projectID
        self.service = service
        self.pageSize = pageSize
    }

    /// Newest first, as the panel lists them.
    public var newestFirst: [HistoryEntry] { entries.reversed() }

    public var lastSequence: Int { entries.last?.sequence ?? 0 }

    /// True when the entry is undone (not part of the current state). Reverts themselves
    /// are never "undone"; unknown while the effective sequences are not known.
    public func isUndone(_ entry: HistoryEntry) -> Bool {
        guard let effectiveSequences, !entry.isRevert else { return false }
        return !effectiveSequences.contains(entry.sequence)
    }

    /// Updates which entries are effective (call after the studio state changes).
    public func setEffectiveSequences(_ sequences: Set<Int>) { effectiveSequences = sequences }

    /// Fetches the operations after the last known one (all of them the first time).
    public func refresh() async {
        if entries.isEmpty { phase = .loading }
        do {
            var cursor: String?
            let after = lastSequence
            var fetched: [HistoryEntry] = []
            repeat {
                let page = try await service.listOperations(projectID: projectID, afterSequence: after, limit: pageSize, cursor: cursor)
                fetched.append(contentsOf: page.items)
                cursor = page.nextCursor
            } while cursor != nil
            let known = Set(entries.map(\.sequence))
            entries.append(contentsOf: fetched.filter { !known.contains($0.sequence) })
            entries.sort { $0.sequence < $1.sequence }
            phase = entries.isEmpty ? .empty : .loaded
        } catch {
            let message = UserMessage.from(error)
            self.message = message
            if entries.isEmpty { phase = .failed(message) }
        }
    }
}
