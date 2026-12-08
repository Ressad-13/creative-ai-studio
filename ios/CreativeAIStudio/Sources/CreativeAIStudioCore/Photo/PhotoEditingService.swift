import CreativeAIStudioClient
import Foundation

/// What the photo editor needs from the backend, in the studio's own types.
public protocol PhotoEditingService: Sendable {
    func photoState(projectID: String) async throws -> PhotoStateSnapshot
    /// Appends a photo operation at `baseSequence`; returns its sequence (the new head).
    func append(
        _ operation: PhotoOperation, projectID: String, baseSequence: Int, clientOperationID: String,
        authorDevice: String?
    ) async throws -> Int
    /// Undoes the last effective edit; returns the sequence of the history.revert.
    func undo(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) async throws -> Int
    /// Redoes the last undone edit; returns the sequence of the history.revert.
    func redo(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) async throws -> Int
}

/// The photo editor's backend over any PhotoEditingService.
public struct PhotoOperationLog: OperationLogBackend {
    public typealias State = PhotoEditState
    private let service: any PhotoEditingService

    public init(_ service: any PhotoEditingService) { self.service = service }

    public func snapshot(projectID: String) async throws -> PhotoStateSnapshot {
        try await service.photoState(projectID: projectID)
    }

    public func append(
        _ operation: PhotoOperation, projectID: String, baseSequence: Int, clientOperationID: String,
        authorDevice: String?
    ) async throws -> Int {
        try await service.append(
            operation, projectID: projectID, baseSequence: baseSequence, clientOperationID: clientOperationID,
            authorDevice: authorDevice
        )
    }

    public func undo(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) async throws -> Int {
        try await service.undo(projectID: projectID, baseSequence: baseSequence, clientOperationID: clientOperationID, authorDevice: authorDevice)
    }

    public func redo(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) async throws -> Int {
        try await service.redo(projectID: projectID, baseSequence: baseSequence, clientOperationID: clientOperationID, authorDevice: authorDevice)
    }
}

public enum PhotoEditingError: Error, Equatable, Sendable {
    /// The server's photo state is of a newer contract than this app understands.
    case unsupportedSchemaVersion(Int)
}

/// The PhotoEditingService of the application, over the API's operation log
/// (StudioService, or any OperationsService).
public struct StudioPhotoEditingService: PhotoEditingService {
    private let operations: any OperationsService

    public init(operations: any OperationsService) {
        self.operations = operations
    }

    public func photoState(projectID: String) async throws -> PhotoStateSnapshot {
        try PhotoStateSnapshot(try await operations.photoState(projectID: projectID))
    }

    public func append(
        _ operation: PhotoOperation, projectID: String, baseSequence: Int, clientOperationID: String,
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

extension StateSnapshot where State == PhotoEditState {
    /// Maps the API's PhotoState; refuses a schema_version this client does not know.
    public init(_ response: PhotoStateResponse) throws {
        guard response.schemaVersion == PhotoEditState.supportedSchemaVersion else {
            throw PhotoEditingError.unsupportedSchemaVersion(response.schemaVersion)
        }
        var adjust = PhotoEditState.Adjustments()
        adjust.exposure = response.adjust.exposure
        adjust.contrast = response.adjust.contrast
        adjust.highlights = response.adjust.highlights
        adjust.shadows = response.adjust.shadows
        adjust.whites = response.adjust.whites
        adjust.blacks = response.adjust.blacks
        adjust.temperature = response.adjust.temperature
        adjust.tint = response.adjust.tint
        adjust.vibrance = response.adjust.vibrance
        adjust.saturation = response.adjust.saturation
        let state = PhotoEditState(
            sourceMediaID: response.sourceMediaId,
            adjust: adjust,
            crop: .init(
                x: response.crop.x, y: response.crop.y, width: response.crop.width, height: response.crop.height,
                aspectRatio: response.crop.aspectRatio
            ),
            rotation: .init(quarterTurns: response.rotation.quarterTurns, angle: response.rotation.angle),
            flip: .init(horizontal: response.flip.horizontal, vertical: response.flip.vertical)
        )
        self.init(
            projectID: response.projectId, schemaVersion: response.schemaVersion, headSequence: response.headSequence,
            state: state, appliedSequences: response.appliedSequences, ignoredSequences: response.ignoredSequences
        )
    }
}
