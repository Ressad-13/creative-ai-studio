import CreativeAIStudioClient
import Foundation
import Observation

/// A registered studio operation (photo.*, video.*, audio.*): absolute values, validated
/// locally with the backend's rules, sent as a JSON parameters object.
public protocol StudioOperation: Equatable, Sendable {
    /// The namespaced type sent as ProjectOperationCreate.type.
    var type: String { get }
    /// False when the backend would refuse the parameters (422 invalid_operation_parameters).
    var isValid: Bool { get }
    /// The `parameters` JSON object, with exactly the backend's keys.
    func parametersJSON() throws -> Data
}

/// The state a studio derives from the operation log (photo, video timeline, audio edit).
public protocol EditableState: Equatable, Sendable {
    associatedtype Operation: StudioOperation
    /// The schema_version of the state endpoint this client understands.
    static var supportedSchemaVersion: Int { get }
    /// The state of a project without edits.
    static var empty: Self { get }
    /// Prefix of the editor's own message keys ("photo", "video", "audio").
    static var messageNamespace: String { get }
    /// The state after an operation, folded like the backend's replay. An operation that
    /// cannot apply changes nothing (the backend lists it in ignored_sequences).
    func applying(_ operation: Operation) -> Self
    /// Why the backend would refuse this operation against this state (unknown clip,
    /// region...), or nil. Checked before an operation is shown or sent.
    func refusal(of operation: Operation) -> UserMessage?
}

extension EditableState {
    public func refusal(of operation: Operation) -> UserMessage? { nil }
}

/// A studio state at a point of the project's history, with the log positions it was
/// computed from (head_sequence, applied_sequences, ignored_sequences).
public struct StateSnapshot<State: EditableState>: Equatable, Sendable {
    public var projectID: String
    public var schemaVersion: Int
    /// The state is computed from the log up to here; the next edit is based on it.
    public var headSequence: Int
    public var state: State
    /// Sequences of the effective operations of this studio, in order.
    public var appliedSequences: [Int]
    /// Effective operations of other namespaces, or that could not apply, in order.
    public var ignoredSequences: [Int]

    public init(
        projectID: String, schemaVersion: Int = State.supportedSchemaVersion, headSequence: Int,
        state: State, appliedSequences: [Int] = [], ignoredSequences: [Int] = []
    ) {
        self.projectID = projectID
        self.schemaVersion = schemaVersion
        self.headSequence = headSequence
        self.state = state
        self.appliedSequences = appliedSequences
        self.ignoredSequences = ignoredSequences
    }

    /// Whether the backend has an effective edit left to undo (it answers 409
    /// nothing_to_undo when none remains; every effective operation counts, whatever
    /// its namespace).
    public var hasEffectiveEdits: Bool { !appliedSequences.isEmpty || !ignoredSequences.isEmpty }
}

/// What an operation-log editor needs from the backend.
public protocol OperationLogBackend<State>: Sendable {
    associatedtype State: EditableState
    func snapshot(projectID: String) async throws -> StateSnapshot<State>
    /// Appends an operation at `baseSequence`; returns its sequence (the new head).
    func append(
        _ operation: State.Operation, projectID: String, baseSequence: Int, clientOperationID: String,
        authorDevice: String?
    ) async throws -> Int
    /// Undoes the last effective edit; returns the sequence of the history.revert.
    func undo(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) async throws -> Int
    /// Redoes the last undone edit; returns the sequence of the history.revert.
    func redo(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) async throws -> Int
}

/// The OperationLogBackend of the application: the API's operation log
/// (OperationsService) plus a state endpoint.
public struct APIOperationLog<State: EditableState>: OperationLogBackend {
    private let operations: any OperationsService
    private let load: @Sendable (String) async throws -> StateSnapshot<State>

    public init(operations: any OperationsService, state: @escaping @Sendable (String) async throws -> StateSnapshot<State>) {
        self.operations = operations
        self.load = state
    }

    public func snapshot(projectID: String) async throws -> StateSnapshot<State> { try await load(projectID) }

    public func append(
        _ operation: State.Operation, projectID: String, baseSequence: Int, clientOperationID: String,
        authorDevice: String?
    ) async throws -> Int {
        try await operations.appendOperation(
            projectID: projectID, type: operation.type, parameters: try operation.parametersJSON(),
            baseSequence: baseSequence, clientOperationID: clientOperationID, authorDevice: authorDevice
        ).sequence
    }

    public func undo(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) async throws -> Int {
        try await operations.undoOperation(
            projectID: projectID, baseSequence: baseSequence, clientOperationID: clientOperationID, authorDevice: authorDevice
        ).sequence
    }

    public func redo(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) async throws -> Int {
        try await operations.redoOperation(
            projectID: projectID, baseSequence: baseSequence, clientOperationID: clientOperationID, authorDevice: authorDevice
        ).sequence
    }
}

/// The editor of one studio of a project, shared by the photo, video and audio studios:
/// the server's state, optimistic local edits, and the operation log through the backend.
///
/// * `preview(_:)` changes only the displayed `state` (a slider or a handle moving).
/// * `commit(_:)` sends one operation with a fresh client_operation_id, based on the
///   last known head. Commits, undos and redos run one at a time, in order.
/// * Operations carry absolute values, so after a sequence_conflict (another device
///   edited) the editor reloads the server state and sends the same operation once more
///   (if it still applies to the new state).
/// * A commit lost to the network keeps its client_operation_id: `retryFailedCommit()`
///   resends it, and the server returns the stored operation if it had arrived.
/// * Undo and redo are done by the backend (history.revert); the state is then reloaded.
@Observable @MainActor
public final class OperationLogEditor<State: EditableState> {
    public typealias Operation = State.Operation

    public let projectID: String
    /// The server's state at `headSequence`.
    public private(set) var committed: State = .empty
    /// What the studio shows: committed state + commits in flight + the live preview.
    public private(set) var state: State = .empty
    /// Nil until the state is loaded.
    public private(set) var headSequence: Int?
    public private(set) var isLoading = false
    public private(set) var canUndo = false
    public private(set) var canRedo = false
    /// The last commit that could not reach the server, kept for `retryFailedCommit()`.
    public private(set) var failedOperation: Operation?
    public var message: UserMessage?

    public var isLoaded: Bool { headSequence != nil }
    public var isSyncing: Bool { !pending.isEmpty || busyCount > 0 }

    private let backend: any OperationLogBackend<State>
    private let authorDevice: String?
    private let makeID: @Sendable () -> String
    private var pending: [Operation] = []
    private var livePreview: Operation?
    private var failedID: String?
    /// Number of undos the backend can redo, as far as this device knows.
    private var redoDepth = 0
    private var busyCount = 0
    private var tail: Task<Void, Never>?

    public init(
        projectID: String, backend: any OperationLogBackend<State>, authorDevice: String? = nil,
        makeID: @escaping @Sendable () -> String = { UUID().uuidString.lowercased() }
    ) {
        self.projectID = projectID
        self.backend = backend
        self.authorDevice = authorDevice
        self.makeID = makeID
    }

    // MARK: Loading

    /// Loads the state (after the queued commits, if any).
    public func load() async {
        await serialized { [self] in
            isLoading = true
            defer { isLoading = false }
            do {
                try await reloadState()
            } catch {
                message = UserMessage.from(error)
            }
        }
    }

    // MARK: Editing

    /// Shows an edit without sending it. Returns false, with a message, when the backend
    /// would refuse it.
    @discardableResult
    public func preview(_ operation: Operation) -> Bool {
        let base = pending.reduce(committed) { $0.applying($1) }
        guard validate(operation, against: base) else { return false }
        livePreview = operation
        recompute()
        return true
    }

    /// Drops the live preview (gesture cancelled).
    public func cancelPreview() {
        livePreview = nil
        recompute()
    }

    /// Sends an edit to the operation log; returns true once the server stored it.
    @discardableResult
    public func commit(_ operation: Operation) async -> Bool {
        livePreview = nil
        guard isLoaded else {
            recompute()
            message = UserMessage(
                key: "\(State.messageNamespace).not_loaded", text: "The project is still loading. Try again in a moment."
            )
            return false
        }
        let base = pending.reduce(committed) { $0.applying($1) }
        guard validate(operation, against: base) else {
            recompute()
            return false
        }
        failedOperation = nil
        failedID = nil
        pending.append(operation)
        recompute()
        let id = makeID()
        return await serialized { [self] in await send(operation, id: id) }
    }

    /// Resends the commit that could not reach the server, with the same client_operation_id.
    @discardableResult
    public func retryFailedCommit() async -> Bool {
        guard let operation = failedOperation, let id = failedID else { return false }
        failedOperation = nil
        failedID = nil
        pending.append(operation)
        recompute()
        return await serialized { [self] in await send(operation, id: id) }
    }

    // MARK: Undo and redo

    public func undo() async {
        await serialized { [self] in await revert(redo: false) }
    }

    public func redo() async {
        await serialized { [self] in await revert(redo: true) }
    }

    // MARK: Internals

    private func send(_ operation: Operation, id: String, isRetry: Bool = false) async -> Bool {
        busyCount += 1
        defer { busyCount -= 1 }
        do {
            guard let head = headSequence else { throw CancellationError() }
            let sequence = try await backend.append(
                operation, projectID: projectID, baseSequence: head, clientOperationID: id, authorDevice: authorDevice
            )
            committed = committed.applying(operation)
            headSequence = sequence
            canUndo = true
            redoDepth = 0
            canRedo = false
            finishPending()
            return true
        } catch let error as APIError where error.code == .sequenceConflict && !isRetry {
            // Another device edited first: take its state, then put this absolute edit on top.
            do {
                try await reloadState()
            } catch {
                finishPending()
                message = UserMessage.from(error)
                return false
            }
            if let refusal = committed.refusal(of: operation) {
                finishPending()  // e.g. the clip was removed on the other device
                message = refusal
                return false
            }
            return await send(operation, id: id, isRetry: true)
        } catch {
            finishPending()
            message = UserMessage.from(error)
            if Self.isRetryable(error) {
                failedOperation = operation
                failedID = id
            }
            return false
        }
    }

    private func revert(redo: Bool, isRetry: Bool = false) async {
        guard let head = headSequence else { return }
        busyCount += 1
        defer { busyCount -= 1 }
        do {
            if redo {
                _ = try await backend.redo(projectID: projectID, baseSequence: head, clientOperationID: makeID(), authorDevice: authorDevice)
                redoDepth = max(0, redoDepth - 1)
            } else {
                _ = try await backend.undo(projectID: projectID, baseSequence: head, clientOperationID: makeID(), authorDevice: authorDevice)
                redoDepth += 1
            }
            // The resulting state depends on the whole history: ask the server.
            try await reloadState(keepRedo: true)
        } catch let error as APIError where error.code == .nothingToUndo {
            canUndo = false
            message = UserMessage.from(error)
        } catch let error as APIError where error.code == .nothingToRedo {
            redoDepth = 0
            canRedo = false
            message = UserMessage.from(error)
        } catch let error as APIError where error.code == .sequenceConflict && !isRetry {
            do {
                try await reloadState()
                await revert(redo: redo, isRetry: true)
            } catch {
                message = UserMessage.from(error)
            }
        } catch {
            message = UserMessage.from(error)
        }
    }

    /// Replaces the committed state with the server's. Without `keepRedo` the redo
    /// knowledge is reset (another device may have edited).
    private func reloadState(keepRedo: Bool = false) async throws {
        let snapshot = try await backend.snapshot(projectID: projectID)
        committed = snapshot.state
        headSequence = snapshot.headSequence
        canUndo = snapshot.hasEffectiveEdits
        if !keepRedo { redoDepth = 0 }
        canRedo = redoDepth > 0
        recompute()
    }

    private func finishPending() {
        if !pending.isEmpty { pending.removeFirst() }
        recompute()
    }

    private func recompute() {
        var next = pending.reduce(committed) { $0.applying($1) }
        if let livePreview { next = next.applying(livePreview) }
        state = next
    }

    private func validate(_ operation: Operation, against base: State) -> Bool {
        guard operation.isValid else {
            message = UserMessage(key: "\(State.messageNamespace).invalid_value", text: "This value is outside the allowed range.")
            return false
        }
        if let refusal = base.refusal(of: operation) {
            message = refusal
            return false
        }
        return true
    }

    /// Network failures, server errors and rate limits may succeed later; a refusal of
    /// the request itself (validation, not found...) will not.
    private static func isRetryable(_ error: any Error) -> Bool {
        guard let error = error as? APIError else { return !(error is CancellationError) }
        return error.status >= 500 || error.status == 429 || error.status == 0
    }

    /// Runs `work` after everything queued before it, one piece of work at a time.
    private func serialized<T: Sendable>(_ work: @escaping @MainActor () async -> T) async -> T {
        let previous = tail
        let task = Task { @MainActor in
            await previous?.value
            return await work()
        }
        tail = Task { _ = await task.value }
        return await task.value
    }
}
