import CreativeAIStudioClient
import Foundation
import Observation

/// The photo studio of one project: the server's photo state, optimistic local edits,
/// and the operation log (commit, undo, redo) through the backend.
///
/// * While a slider moves, `preview(_:)` changes only the displayed `state`.
/// * On release, `commit(_:)` sends one operation with a fresh client_operation_id,
///   based on the last known head. Commits, undos and redos run one at a time, in order.
/// * Operations carry absolute values, so after a sequence_conflict (another device
///   edited) the model reloads the server state and sends the same operation once more.
/// * A commit lost to the network keeps its client_operation_id: `retryFailedCommit()`
///   resends it, and the server returns the stored operation if it had arrived.
/// * Undo and redo are done by the backend (history.revert); the state is then reloaded.
@Observable @MainActor
public final class PhotoEditorModel {
    public let projectID: String
    public let tools: PhotoToolRegistry

    /// The server's state at `headSequence`.
    public private(set) var committed = PhotoEditState.neutral
    /// What the viewer shows: committed state + commits in flight + the live preview.
    public private(set) var state = PhotoEditState.neutral
    /// Nil until the photo state is loaded.
    public private(set) var headSequence: Int?
    public private(set) var isLoading = false
    public private(set) var canUndo = false
    public private(set) var canRedo = false
    /// The last commit that could not reach the server, kept for `retryFailedCommit()`.
    public private(set) var failedOperation: PhotoOperation?
    public var message: UserMessage?

    public var isLoaded: Bool { headSequence != nil }
    public var isSyncing: Bool { !pending.isEmpty || busyCount > 0 }
    public var renderPlan: PhotoRenderPlan { PhotoRenderPlan(state: state) }

    private let service: any PhotoEditingService
    private let authorDevice: String?
    private let makeID: @Sendable () -> String
    private var pending: [PhotoOperation] = []
    private var livePreview: PhotoOperation?
    private var failedID: String?
    /// Number of undos the backend can redo, as far as this device knows.
    private var redoDepth = 0
    private var busyCount = 0
    private var tail: Task<Void, Never>?

    public init(
        projectID: String, service: any PhotoEditingService, tools: PhotoToolRegistry = .standard,
        authorDevice: String? = nil, makeID: @escaping @Sendable () -> String = { UUID().uuidString.lowercased() }
    ) {
        self.projectID = projectID
        self.service = service
        self.tools = tools
        self.authorDevice = authorDevice
        self.makeID = makeID
    }

    // MARK: Loading

    /// Loads the photo state (after the queued commits, if any).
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

    /// Shows an edit without sending it (a slider moving). Returns false, with a
    /// message, when the backend would refuse the value.
    @discardableResult
    public func preview(_ operation: PhotoOperation) -> Bool {
        guard validate(operation) else { return false }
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
    public func commit(_ operation: PhotoOperation) async -> Bool {
        livePreview = nil
        guard isLoaded else {
            recompute()
            message = UserMessage(key: "photo.not_loaded", text: "The photo is still loading. Try again in a moment.")
            return false
        }
        guard validate(operation) else {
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

    private func send(_ operation: PhotoOperation, id: String, isRetry: Bool = false) async -> Bool {
        busyCount += 1
        defer { busyCount -= 1 }
        do {
            guard let head = headSequence else { throw CancellationError() }
            let sequence = try await service.append(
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
                _ = try await service.redo(projectID: projectID, baseSequence: head, clientOperationID: makeID(), authorDevice: authorDevice)
                redoDepth = max(0, redoDepth - 1)
            } else {
                _ = try await service.undo(projectID: projectID, baseSequence: head, clientOperationID: makeID(), authorDevice: authorDevice)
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
        let snapshot = try await service.photoState(projectID: projectID)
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

    private func validate(_ operation: PhotoOperation) -> Bool {
        guard operation.isValid else {
            message = UserMessage(key: "photo.invalid_value", text: "This value is outside the allowed range.")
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
