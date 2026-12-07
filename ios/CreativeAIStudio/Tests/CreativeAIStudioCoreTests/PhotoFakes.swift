import CreativeAIStudioAPI
import CreativeAIStudioClient
import CreativeAIStudioCore
import Foundation

/// Directory of the API package's samples captured from the real backend.
enum PhotoSamples {
    static let directory = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()  // ios/CreativeAIStudio
        .deletingLastPathComponent()
        .appendingPathComponent("CreativeAIStudioAPI/Tests/CreativeAIStudioClientTests/Samples")

    static func data(_ name: String) throws -> Data {
        try Data(contentsOf: directory.appendingPathComponent("\(name).json"))
    }
}

/// In-memory photo backend with the server's rules: base_sequence must equal the head
/// (sequence_conflict with head_sequence), client_operation_id is idempotent, undo and
/// redo append to the log, nothing_to_undo / nothing_to_redo, a new edit clears redo.
actor FakePhotoBackend: PhotoEditingService {
    struct Call: Equatable {
        var kind: String
        var baseSequence: Int
        var clientOperationID: String
    }

    var head = 0
    var effective: [(sequence: Int, operation: PhotoOperation)] = []
    var redoStack: [(sequence: Int, operation: PhotoOperation)] = []
    var stored: [String: Int] = [:]
    var calls: [Call] = []
    var stateReads = 0
    /// Thrown by the next append, undo or redo (before anything is stored).
    var failure: (any Error)?
    /// When true, the next append is stored but its answer is lost (network cut).
    var loseNextAnswer = false
    private var gate: CheckedContinuation<Void, Never>?
    private var gateClosed = false

    func setFailure(_ error: (any Error)?) { failure = error }
    func setLoseNextAnswer() { loseNextAnswer = true }
    func closeGate() { gateClosed = true }
    func openGate() {
        gateClosed = false
        gate?.resume()
        gate = nil
    }
    var isWaitingAtGate: Bool { gate != nil }

    /// Another device appends an edit.
    func editFromAnotherDevice(_ operation: PhotoOperation) {
        head += 1
        effective.append((head, operation))
        redoStack = []
    }

    func photoState(projectID: String) -> PhotoStateSnapshot {
        stateReads += 1
        let state = effective.reduce(PhotoEditState.neutral) { $0.applying($1.operation) }
        return PhotoStateSnapshot(
            projectID: projectID, headSequence: head, state: state, appliedSequences: effective.map(\.sequence)
        )
    }

    func append(
        _ operation: PhotoOperation, projectID: String, baseSequence: Int, clientOperationID: String,
        authorDevice: String?
    ) async throws -> Int {
        calls.append(Call(kind: operation.type, baseSequence: baseSequence, clientOperationID: clientOperationID))
        if gateClosed { await withCheckedContinuation { gate = $0 } }
        if let failure {
            self.failure = nil
            throw failure
        }
        if let sequence = stored[clientOperationID] { return sequence }  // replay: 200
        guard baseSequence == head else {
            throw APIError(status: 409, code: .sequenceConflict, message: "Newer operations.", headSequence: head)
        }
        _ = try operation.parametersJSON()  // the server validates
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
        if let failure {
            self.failure = nil
            throw failure
        }
        guard baseSequence == head else {
            throw APIError(status: 409, code: .sequenceConflict, message: "", headSequence: head)
        }
        guard let last = effective.popLast() else {
            throw APIError(status: 409, code: .nothingToUndo, message: "The project has no edit left to undo.")
        }
        redoStack.append(last)
        head += 1
        return head
    }

    func redo(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) throws -> Int {
        calls.append(Call(kind: "redo", baseSequence: baseSequence, clientOperationID: clientOperationID))
        guard baseSequence == head else {
            throw APIError(status: 409, code: .sequenceConflict, message: "", headSequence: head)
        }
        guard let next = redoStack.popLast() else {
            throw APIError(status: 409, code: .nothingToRedo, message: "There is nothing to redo.")
        }
        effective.append(next)
        head += 1
        return head
    }
}

/// An OperationsService answering with real backend samples and recording what it was sent.
actor RecordingOperations: OperationsService {
    var appended: [(type: String, parameters: Data, base: Int, id: String)] = []

    func appendOperation(
        projectID: String, type: String, parameters: Data, baseSequence: Int, clientOperationID: String,
        authorDevice: String?
    ) throws -> ProjectOperation {
        appended.append((type, parameters, baseSequence, clientOperationID))
        return try sampleOperation("photo_adjust_created")
    }

    func undoOperation(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) throws -> ProjectOperation {
        try sampleOperation("photo_undo_created")
    }

    func redoOperation(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) throws -> ProjectOperation {
        try sampleOperation("photo_redo_created")
    }

    func photoState(projectID: String) throws -> PhotoStateResponse {
        try JSONDecoder().decode(PhotoStateResponse.self, from: PhotoSamples.data("photo_state"))
    }

    private func sampleOperation(_ name: String) throws -> ProjectOperation {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { _ in Date() }  // dates are not under test here
        return try decoder.decode(ProjectOperation.self, from: PhotoSamples.data(name))
    }
}

/// A renderer over image sizes: executes the plan geometry like a real renderer would,
/// and records the plans it received.
final class FakeSizeRenderer: PhotoRenderer, @unchecked Sendable {
    struct Image: Equatable {
        var width: Int
        var height: Int
    }

    private(set) var plans: [PhotoRenderPlan] = []

    func render(_ image: Image, plan: PhotoRenderPlan) throws -> Image {
        plans.append(plan)
        let size = plan.outputSize(sourceWidth: image.width, sourceHeight: image.height)
        return Image(width: size.width, height: size.height)
    }
}
