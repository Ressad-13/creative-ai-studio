import CreativeAIStudioClient
import Foundation
import Observation

/// The photo studio of one project: the photo tools and render plan over the shared
/// operation-log editor (OperationLogEditor<PhotoEditState>), which holds the server's
/// photo state, optimistic local edits, idempotent commits, sequence_conflict handling
/// and undo/redo through the backend.
@Observable @MainActor
public final class PhotoEditorModel {
    public let projectID: String
    public let tools: PhotoToolRegistry
    /// The shared editor (also used by the video and audio studios).
    public let editor: OperationLogEditor<PhotoEditState>

    public init(
        projectID: String, service: any PhotoEditingService, tools: PhotoToolRegistry = .standard,
        authorDevice: String? = nil, makeID: @escaping @Sendable () -> String = { UUID().uuidString.lowercased() }
    ) {
        self.projectID = projectID
        self.tools = tools
        editor = OperationLogEditor(
            projectID: projectID, backend: PhotoOperationLog(service), authorDevice: authorDevice, makeID: makeID
        )
    }

    /// The server's state at `headSequence`.
    public var committed: PhotoEditState { editor.committed }
    /// What the viewer shows: committed state + commits in flight + the live preview.
    public var state: PhotoEditState { editor.state }
    public var headSequence: Int? { editor.headSequence }
    public var isLoading: Bool { editor.isLoading }
    public var canUndo: Bool { editor.canUndo }
    public var canRedo: Bool { editor.canRedo }
    public var failedOperation: PhotoOperation? { editor.failedOperation }
    public var message: UserMessage? {
        get { editor.message }
        set { editor.message = newValue }
    }
    public var isLoaded: Bool { editor.isLoaded }
    public var isSyncing: Bool { editor.isSyncing }
    public var renderPlan: PhotoRenderPlan { PhotoRenderPlan(state: state) }

    public func load() async { await editor.load() }
    @discardableResult public func preview(_ operation: PhotoOperation) -> Bool { editor.preview(operation) }
    public func cancelPreview() { editor.cancelPreview() }
    @discardableResult public func commit(_ operation: PhotoOperation) async -> Bool { await editor.commit(operation) }
    @discardableResult public func retryFailedCommit() async -> Bool { await editor.retryFailedCommit() }
    public func undo() async { await editor.undo() }
    public func redo() async { await editor.redo() }
}
