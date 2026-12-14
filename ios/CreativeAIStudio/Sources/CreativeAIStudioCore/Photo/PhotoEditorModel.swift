import CreativeAIStudioAPI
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

    /// What the server can store (operation catalog); `.unknown` until `loadCapabilities`.
    public private(set) var capabilities: PhotoCapabilities = .unknown

    public init(
        projectID: String, service: any PhotoEditingService, tools: PhotoToolRegistry = .standard,
        authorDevice: String? = nil, outbox: OperationOutbox? = nil,
        makeID: @escaping @Sendable () -> String = { UUID().uuidString.lowercased() }
    ) {
        self.projectID = projectID
        self.tools = tools
        editor = OperationLogEditor(
            projectID: projectID, backend: PhotoOperationLog(service), authorDevice: authorDevice, outbox: outbox,
            makeID: makeID
        )
    }

    /// Reads the server's operation catalog. Failure is not an error for the user: the
    /// contract v1 tools stay available and the advanced features stay "not available".
    public func loadCapabilities(from states: any StudioStatesService) async {
        if let catalog = try? await states.operationCatalog() {
            capabilities = PhotoCapabilities(catalogTypes: catalog.types.map(\._type))
        }
    }

    /// Sets the capabilities directly (tests, previews).
    public func setCapabilities(_ capabilities: PhotoCapabilities) { self.capabilities = capabilities }

    /// The advanced settings sections (white balance, tone and levels, color).
    public var sections: [PhotoAdjustmentSection] { PhotoAdjustmentSection.all }

    /// False when the connected server does not register the tool's operation type.
    public func isEnabled(_ tool: PhotoTool) -> Bool { !capabilities.missingStandardTypes.contains(tool.operationType) }

    /// Puts a section back to neutral in one edit (one history entry). False when it
    /// already was neutral or the edit was not stored.
    @discardableResult
    public func reset(_ section: PhotoAdjustmentSection) async -> Bool {
        guard let operation = section.resetOperation(from: state) else { return false }
        return await commit(operation)
    }

    /// Puts every edit back to neutral (adjustments, crop, rotation, flip), one edit per
    /// changed kind, each undoable. The source image is kept.
    public func resetAll() async {
        let current = state
        if !current.adjust.isNeutral {
            await commit(.adjust(Dictionary(uniqueKeysWithValues: current.adjust.changedFields.map { ($0, 0.0) })))
        }
        if !current.crop.isFull { await commit(.crop(.full)) }
        if current.rotation != .init() { await commit(.rotate(quarterTurns: 0, angle: 0)) }
        if current.flip != .init() { await commit(.flip(horizontal: false, vertical: false)) }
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
    /// Edits kept on the device until the server can be reached.
    public var waitingCount: Int { editor.waitingCount }
    public var renderPlan: PhotoRenderPlan { PhotoRenderPlan(state: state) }

    public func load() async { await editor.load() }
    @discardableResult public func preview(_ operation: PhotoOperation) -> Bool { editor.preview(operation) }
    public func cancelPreview() { editor.cancelPreview() }
    @discardableResult public func commit(_ operation: PhotoOperation) async -> Bool { await editor.commit(operation) }
    @discardableResult public func retryFailedCommit() async -> Bool { await editor.retryFailedCommit() }
    public func undo() async { await editor.undo() }
    public func redo() async { await editor.redo() }
    public func synchronize() async { await editor.synchronize() }
}
