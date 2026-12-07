import CreativeAIStudioAPI
import CreativeAIStudioClient
import CreativeAIStudioCore
import Foundation
import Testing

@Suite struct PhotoEditStateTests {
    @Test func decodesTheRealBackendPhotoState() throws {
        let state = try JSONDecoder().decode(PhotoEditState.self, from: PhotoSamples.data("photo_state"))
        #expect(state.adjust.exposure == 0.7)
        #expect(state.adjust.contrast == 12)
        #expect(state.adjust.changedFields == [.exposure, .contrast])
        #expect(state.crop == .init(x: 0.1, y: 0.2, width: 0.8, height: 0.6, aspectRatio: "4:3"))
        #expect(state.rotation == .init(quarterTurns: 1, angle: -2.5))
        #expect(state.flip == .init(horizontal: true, vertical: false))
        #expect(state.sourceMediaID == nil)

        // The same body through the generated client type and the snapshot mapping.
        let response = try JSONDecoder().decode(PhotoStateResponse.self, from: PhotoSamples.data("photo_state"))
        let snapshot = try PhotoStateSnapshot(response)
        #expect(snapshot.state == state)
        #expect(snapshot.headSequence == 4)
        #expect(snapshot.appliedSequences == [1, 2, 3, 4])
        #expect(snapshot.hasEffectiveEdits)
    }

    @Test func neutralDefaultsMatchTheBackend() throws {
        let empty = try JSONDecoder().decode(PhotoEditState.self, from: Data("{}".utf8))
        #expect(empty == .neutral)
        #expect(empty.isNeutral)
        #expect(empty.crop == .full)
        let encoded = try JSONSerialization.jsonObject(with: JSONEncoder().encode(PhotoEditState.neutral)) as? [String: Any]
        #expect(encoded?["source_media_id"] is NSNull)
        let crop = encoded?["crop"] as? [String: Any]
        #expect(crop?["aspect_ratio"] is NSNull)
        #expect(crop?["width"] as? Double == 1)
        let roundTrip = try JSONDecoder().decode(PhotoEditState.self, from: JSONEncoder().encode(PhotoEditState.neutral))
        #expect(roundTrip == .neutral)
    }

    @Test func anUnknownSchemaVersionIsRefused() throws {
        var response = try JSONDecoder().decode(PhotoStateResponse.self, from: PhotoSamples.data("photo_state"))
        response.schemaVersion = 2
        #expect(throws: PhotoEditingError.unsupportedSchemaVersion(2)) { try PhotoStateSnapshot(response) }
        #expect(UserMessage.from(PhotoEditingError.unsupportedSchemaVersion(2)).key == "photo.unsupported_version")
    }

    @Test func applyingFoldsLikeTheBackendReplay() {
        // The same edits as the captured sample, applied locally, give the server's state.
        var state = PhotoEditState.neutral
        state = state.applying(.adjust([.exposure: 0.7, .contrast: 12]))
        state = state.applying(.crop(.init(x: 0.1, y: 0.2, width: 0.8, height: 0.6, aspectRatio: "4:3")))
        state = state.applying(.rotate(quarterTurns: 1, angle: -2.5))
        state = state.applying(.flip(horizontal: true))
        #expect(state.rotation == .init(quarterTurns: 1, angle: -2.5))
        #expect(state.flip.horizontal && !state.flip.vertical)

        // Absolute values: only named fields change; a new crop replaces the whole crop.
        state = state.applying(.adjust([.contrast: -30]))
        #expect(state.adjust.exposure == 0.7)
        #expect(state.adjust.contrast == -30)
        state = state.applying(.rotate(angle: 3))
        #expect(state.rotation.quarterTurns == 1)
        state = state.applying(.crop(.init(x: 0, y: 0, width: 0.5, height: 0.5)))
        #expect(state.crop.aspectRatio == nil)
        // An invalid operation changes nothing.
        #expect(state.applying(.adjust([.exposure: 9])) == state)
    }
}

@Suite struct PhotoCropTests {
    @Test func centeredCropKeepsTheDisplayedAspect() throws {
        let square = try #require(PhotoEditState.Crop.centered(aspectRatio: "1:1", sourceWidth: 4000, sourceHeight: 3000))
        #expect(square == .init(x: 0.125, y: 0, width: 0.75, height: 1, aspectRatio: "1:1"))
        #expect(PhotoOperation.crop(square).isValid)
        let wide = try #require(PhotoEditState.Crop.centered(aspectRatio: "16:9", sourceWidth: 4000, sourceHeight: 3000))
        #expect(wide.width == 1)
        #expect(abs(wide.height - 0.75) < 1e-12)
        // Turned a quarter: a 16:9 display needs a tall region of the landscape source.
        let turned = try #require(PhotoEditState.Crop.centered(aspectRatio: "16:9", sourceWidth: 4000, sourceHeight: 3000, quarterTurns: 1))
        let size = PhotoRenderPlan(state: .init(crop: turned, rotation: .init(quarterTurns: 1)))
            .outputSize(sourceWidth: 4000, sourceHeight: 3000)
        #expect(abs(Double(size.width) / Double(size.height) - 16.0 / 9.0) < 0.01)
        #expect(PhotoEditState.Crop.centered(aspectRatio: "0:1", sourceWidth: 1, sourceHeight: 1) == nil)
    }
}

@Suite struct PhotoOperationTests {
    func json(_ operation: PhotoOperation) throws -> String {
        String(decoding: try operation.parametersJSON(), as: UTF8.self)
    }

    @Test func parametersUseTheBackendKeys() throws {
        let media = UUID().uuidString.lowercased()
        #expect(try json(.source(mediaID: media)) == #"{"media_id":"\#(media)"}"#)
        #expect(try json(.adjust([.exposure: 0.5, .tint: -20])) == #"{"exposure":0.5,"tint":-20}"#)
        #expect(try json(.crop(.init(x: 0.25, y: 0, width: 0.5, height: 1, aspectRatio: "4:3")))
            == #"{"aspect_ratio":"4:3","height":1,"width":0.5,"x":0.25,"y":0}"#)
        #expect(try json(.crop(.full)) == #"{"aspect_ratio":null,"height":1,"width":1,"x":0,"y":0}"#)
        #expect(try json(.rotate(quarterTurns: 3)) == #"{"quarter_turns":3}"#)
        #expect(try json(.rotate(quarterTurns: 1, angle: -2.5)) == #"{"angle":-2.5,"quarter_turns":1}"#)
        #expect(try json(.flip(vertical: true)) == #"{"vertical":true}"#)
        #expect(PhotoOperation.adjust([.saturation: 1]).type == "photo.adjust")
        #expect(PhotoOperation.registeredTypes.count == 5)
    }

    @Test func validationMirrorsTheBackendRanges() {
        #expect(PhotoOperation.adjust([.exposure: 5]).isValid)
        #expect(PhotoOperation.adjust([.exposure: 5.01]).problems == [.outOfRange("exposure")])
        #expect(PhotoOperation.adjust([.contrast: -100, .whites: 100]).isValid)
        #expect(PhotoOperation.adjust([.vibrance: 101]).problems == [.outOfRange("vibrance")])
        #expect(PhotoOperation.adjust([.shadows: .nan]).problems == [.notFinite("shadows")])
        #expect(PhotoOperation.adjust([:]).problems == [.empty])
        #expect(PhotoOperation.rotate().problems == [.empty])
        #expect(PhotoOperation.rotate(quarterTurns: 4).problems == [.outOfRange("quarter_turns")])
        #expect(PhotoOperation.rotate(angle: -45).isValid)
        #expect(PhotoOperation.rotate(angle: 45.5).problems == [.outOfRange("angle")])
        #expect(PhotoOperation.flip().problems == [.empty])
        #expect(PhotoOperation.source(mediaID: "not-a-uuid").problems == [.invalidMediaID])
        #expect(PhotoOperation.crop(.init(x: 0.5, y: 0, width: 0.5, height: 1)).isValid)
        #expect(PhotoOperation.crop(.init(x: 0.6, y: 0, width: 0.5, height: 1)).problems == [.cropOutsideImage])
        #expect(PhotoOperation.crop(.init(x: 0, y: 0, width: 0, height: 1)).problems == [.outOfRange("width")])
        #expect(PhotoOperation.crop(.init(x: -0.1, y: 0, width: 0.5, height: 1)).problems == [.outOfRange("x")])
        #expect(throws: PhotoOperationError.self) { try PhotoOperation.flip().parametersJSON() }
    }

    @Test func aspectRatioPattern() {
        for valid in ["4:3", "1:1", "16:9", "999:1"] { #expect(PhotoOperation.isValidAspectRatio(valid), "\(valid)") }
        for invalid in ["0:1", "04:3", "1000:1", "4/3", "4:", ":3", "4:3:2", "a:b", ""] {
            #expect(!PhotoOperation.isValidAspectRatio(invalid), "\(invalid)")
        }
    }
}

@Suite struct PhotoRenderPlanTests {
    @Test func aNeutralStateIsTheOriginal() {
        #expect(PhotoRenderPlan(state: .neutral).isIdentity)
    }

    @Test func stepsAreOrderedOrientationStraightenCropAdjust() {
        let state = PhotoEditState(
            adjust: .init([.exposure: 1]),
            crop: .init(x: 0, y: 0, width: 0.5, height: 1),
            rotation: .init(quarterTurns: 1, angle: 2),
            flip: .init(horizontal: true)
        )
        let plan = PhotoRenderPlan(state: state)
        #expect(plan.steps.count == 4)
        #expect(plan.steps[0] == .orient(quarterTurns: 1, flipHorizontal: true, flipVertical: false))
        #expect(plan.steps[1] == .straighten(degrees: 2))
        // Left half of the source, mirrored -> right half, turned clockwise -> bottom half.
        #expect(plan.steps[2] == .crop(.init(x: 0, y: 0.5, width: 1, height: 0.5)))
        #expect(plan.steps[3] == .adjust(state.adjust))
    }

    @Test func orientedRectFollowsTheContent() {
        let topLeft = NormalizedRect(x: 0, y: 0, width: 0.25, height: 0.5)
        // A quarter turn clockwise moves the top-left corner to the top right.
        #expect(PhotoRenderPlan.orientedRect(topLeft, quarterTurns: 1, flipHorizontal: false, flipVertical: false)
            == .init(x: 0.5, y: 0, width: 0.5, height: 0.25))
        #expect(PhotoRenderPlan.orientedRect(topLeft, quarterTurns: 2, flipHorizontal: false, flipVertical: false)
            == .init(x: 0.75, y: 0.5, width: 0.25, height: 0.5))
        #expect(PhotoRenderPlan.orientedRect(topLeft, quarterTurns: 0, flipHorizontal: false, flipVertical: true)
            == .init(x: 0, y: 0.5, width: 0.25, height: 0.5))
        // Four quarter turns are the identity.
        #expect(PhotoRenderPlan.orientedRect(topLeft, quarterTurns: 4, flipHorizontal: false, flipVertical: false) == topLeft)
    }

    @Test func outputSizeAndFillScale() {
        let renderer = FakeSizeRenderer()
        let state = PhotoEditState(crop: .init(x: 0, y: 0, width: 0.5, height: 0.25), rotation: .init(quarterTurns: 1))
        let output = try? renderer.render(.init(width: 4000, height: 3000), plan: PhotoRenderPlan(state: state))
        #expect(output == .init(width: 750, height: 2000))  // the source region 2000 x 750, turned a quarter
        #expect(renderer.plans.count == 1)
        #expect(PhotoRenderPlan.straightenFillScale(degrees: 0, width: 4, height: 3) == 1)
        let scale = PhotoRenderPlan.straightenFillScale(degrees: 10, width: 4, height: 3)
        #expect(abs(scale - (cos(Double.pi / 18) + sin(Double.pi / 18) * 4 / 3)) < 1e-12)
    }
}

@Suite struct PhotoToolRegistryTests {
    @Test func standardToolsCoverContractVersion1() {
        let registry = PhotoToolRegistry.standard
        #expect(registry.tools(in: .light).count == 6)
        #expect(registry.tools(in: .color).count == 4)
        #expect(Set(registry.tools.map(\.operationType)) == PhotoOperation.registeredTypes.subtracting(["photo.source"]))
        let sliders = registry.tools.compactMap { tool -> PhotoEditState.Adjustments.Field? in
            if case .slider(let field) = tool.control { return field }
            return nil
        }
        #expect(sliders == PhotoEditState.Adjustments.Field.allCases)
        #expect(registry.tool(id: "crop")?.localizationKey == "photo.tool.crop")
    }

    @Test func onlyBackendOperationTypesCanBeRegistered() throws {
        var registry = PhotoToolRegistry.standard
        let healing = PhotoTool(id: "heal", title: "Heal", symbol: "bandage", group: .geometry, operationType: "photo.heal", control: .crop)
        #expect(throws: PhotoToolRegistrationError.unsupportedOperationType("photo.heal")) { try registry.register(healing) }
        let duplicate = PhotoTool(id: "crop", title: "Crop", symbol: "crop", group: .geometry, operationType: "photo.crop", control: .crop)
        #expect(throws: PhotoToolRegistrationError.duplicateID("crop")) { try registry.register(duplicate) }
    }
}

@Suite struct StudioPhotoEditingServiceTests {
    @Test func sendsTheTypedOperationAsJSON() async throws {
        let operations = RecordingOperations()
        let service = StudioPhotoEditingService(operations: operations)
        let sequence = try await service.append(
            .adjust([.exposure: 0.7]), projectID: "p", baseSequence: 0, clientOperationID: "c1", authorDevice: nil
        )
        #expect(sequence == 1)
        let sent = try #require(await operations.appended.first)
        #expect(sent.type == "photo.adjust")
        #expect(String(decoding: sent.parameters, as: UTF8.self) == #"{"exposure":0.7}"#)
        #expect(sent.base == 0 && sent.id == "c1")
        #expect(try await service.undo(projectID: "p", baseSequence: 4, clientOperationID: "c2", authorDevice: nil) == 5)
        #expect(try await service.redo(projectID: "p", baseSequence: 5, clientOperationID: "c3", authorDevice: nil) == 6)
        #expect(try await service.photoState(projectID: "p").state.flip.horizontal)

        // An invalid operation never leaves the device.
        await #expect(throws: PhotoOperationError.self) {
            _ = try await service.append(.rotate(), projectID: "p", baseSequence: 0, clientOperationID: "c4", authorDevice: nil)
        }
        #expect(await operations.appended.count == 1)
    }
}

@MainActor @Suite struct PhotoEditorModelTests {
    func loadedModel(_ backend: FakePhotoBackend) async -> PhotoEditorModel {
        let model = PhotoEditorModel(projectID: "p", service: backend)
        await model.load()
        return model
    }

    @Test func loadsTheServerState() async {
        let backend = FakePhotoBackend()
        await backend.editFromAnotherDevice(.adjust([.exposure: 1]))
        let model = await loadedModel(backend)
        #expect(model.headSequence == 1)
        #expect(model.state.adjust.exposure == 1)
        #expect(model.canUndo)
        #expect(!model.canRedo)
    }

    @Test func previewIsLocalAndCommitSendsOneOperation() async {
        let backend = FakePhotoBackend()
        let model = await loadedModel(backend)
        for value in stride(from: 0.0, through: 40, by: 10) {
            #expect(model.preview(.adjust([.contrast: value])))
        }
        #expect(model.state.adjust.contrast == 40)
        #expect(model.committed.adjust.contrast == 0)
        #expect(await backend.calls.isEmpty)

        #expect(await model.commit(.adjust([.contrast: 40])))
        #expect(model.committed.adjust.contrast == 40)
        #expect(model.headSequence == 1)
        #expect(model.canUndo)
        let calls = await backend.calls
        #expect(calls.count == 1)
        #expect(calls.first?.baseSequence == 0)
        #expect(UUID(uuidString: calls.first?.clientOperationID ?? "") != nil)

        model.preview(.adjust([.contrast: 80]))
        model.cancelPreview()
        #expect(model.state.adjust.contrast == 40)
    }

    @Test func theEditIsShownWhileTheCommitIsInFlight() async {
        let backend = FakePhotoBackend()
        let model = await loadedModel(backend)
        await backend.closeGate()
        let commit = Task { await model.commit(.flip(horizontal: true)) }
        while !(await backend.isWaitingAtGate) { await Task.yield() }
        #expect(model.state.flip.horizontal)  // optimistic
        #expect(!model.committed.flip.horizontal)
        #expect(model.isSyncing)
        await backend.openGate()
        #expect(await commit.value)
        #expect(model.committed.flip.horizontal)
        #expect(!model.isSyncing)
    }

    @Test func commitsAreSentInOrderEachOnTheNewHead() async {
        let backend = FakePhotoBackend()
        let model = await loadedModel(backend)
        async let first = model.commit(.adjust([.exposure: 1]))
        async let second = model.commit(.adjust([.saturation: 2]))
        async let third = model.rotateTwice()
        _ = await (first, second, third)
        // Each operation was based on the head left by the previous one.
        #expect(await backend.calls.map(\.baseSequence) == [0, 1, 2, 3])
        #expect(model.committed.adjust.exposure == 1)
        #expect(model.committed.adjust.saturation == 2)
        #expect(model.committed.rotation.quarterTurns == 2)
        #expect(model.committed == (await backend.photoState(projectID: "p")).state)
        #expect(model.headSequence == 4)
    }

    @Test func aSequenceConflictReloadsThenResendsTheSameOperation() async {
        let backend = FakePhotoBackend()
        let model = await loadedModel(backend)
        await backend.editFromAnotherDevice(.adjust([.saturation: -50]))
        #expect(await model.commit(.adjust([.exposure: 0.5])))
        let calls = await backend.calls
        #expect(calls.map(\.baseSequence) == [0, 1])
        #expect(calls[0].clientOperationID == calls[1].clientOperationID)
        // Both edits survive: the other device's and this one.
        #expect(model.committed.adjust.saturation == -50)
        #expect(model.committed.adjust.exposure == 0.5)
        #expect(model.headSequence == 2)
        #expect(model.message == nil)
    }

    @Test func aLostAnswerIsRetriedWithTheSameClientOperationID() async {
        let backend = FakePhotoBackend()
        let model = await loadedModel(backend)
        await backend.setLoseNextAnswer()
        #expect(await model.commit(.adjust([.tint: 10])) == false)
        #expect(model.message?.key == "error.offline")
        #expect(model.failedOperation == .adjust([.tint: 10]))
        #expect(model.state.adjust.tint == 0)  // back to what the server confirmed

        #expect(await model.retryFailedCommit())
        let calls = await backend.calls
        #expect(calls.count == 2)
        #expect(calls[0].clientOperationID == calls[1].clientOperationID)
        #expect(await backend.effective.count == 1)  // stored once
        #expect(model.state.adjust.tint == 10)
        #expect(model.failedOperation == nil)
    }

    @Test func aRefusedOperationIsNotKeptForRetry() async {
        let backend = FakePhotoBackend()
        let model = await loadedModel(backend)
        await backend.setFailure(APIError(
            status: 422, code: .invalidOperationParameters, message: "The parameters are invalid for the operation type photo.adjust."
        ))
        #expect(await model.commit(.adjust([.blacks: 5])) == false)
        #expect(model.failedOperation == nil)
        #expect(model.message?.key == "error.invalid_operation_parameters")
        #expect(model.state == .neutral)
    }

    @Test func invalidValuesAreRefusedLocally() async {
        let backend = FakePhotoBackend()
        let model = await loadedModel(backend)
        #expect(!model.preview(.adjust([.exposure: 6])))
        #expect(model.message?.key == "photo.invalid_value")
        #expect(await model.commit(.rotate(quarterTurns: 7)) == false)
        #expect(await backend.calls.isEmpty)
    }

    @Test func commitBeforeLoadingIsRefused() async {
        let backend = FakePhotoBackend()
        let model = PhotoEditorModel(projectID: "p", service: backend)
        #expect(await model.commit(.flip(horizontal: true)) == false)
        #expect(model.message?.key == "photo.not_loaded")
        #expect(model.state == .neutral)
    }

    @Test func undoAndRedoGoThroughTheBackend() async {
        let backend = FakePhotoBackend()
        let model = await loadedModel(backend)
        await model.commit(.adjust([.exposure: 1]))
        await model.commit(.flip(vertical: true))

        await model.undo()
        #expect(model.state.flip.vertical == false)
        #expect(model.state.adjust.exposure == 1)
        #expect(model.headSequence == 3)
        #expect(model.canRedo)
        await model.undo()
        #expect(model.state == .neutral)

        await model.redo()
        #expect(model.state.adjust.exposure == 1)
        #expect(model.canRedo)
        await model.redo()
        #expect(model.state.flip.vertical)
        #expect(!model.canRedo)

        // A new edit clears redo.
        await model.undo()
        await model.commit(.adjust([.exposure: 2]))
        #expect(!model.canRedo)
        await model.redo()
        #expect(model.message?.key == "error.nothing_to_redo")
    }

    @Test func nothingToUndoDisablesUndo() async {
        let backend = FakePhotoBackend()
        let model = await loadedModel(backend)
        #expect(!model.canUndo)
        await model.undo()
        #expect(model.message?.key == "error.nothing_to_undo")
        #expect(!model.canUndo)
        #expect(await backend.calls.map(\.kind) == ["undo"])
    }

    @Test func undoAfterAnotherDeviceEditedReloadsAndRetries() async {
        let backend = FakePhotoBackend()
        let model = await loadedModel(backend)
        await model.commit(.adjust([.exposure: 1]))
        await backend.editFromAnotherDevice(.adjust([.exposure: 3]))
        await model.undo()
        // The undo applies to the latest edit (the other device's), after a reload.
        #expect(await backend.calls.map(\.kind) == ["photo.adjust", "undo", "undo"])
        #expect(model.state.adjust.exposure == 1)
        #expect(model.message == nil)
    }

    @Test func aMixedProjectHasNoPhotoState() async throws {
        let model = PhotoEditorModel(projectID: "p", service: StudioPhotoEditingService(operations: NotAPhotoProject()))
        await model.load()
        #expect(!model.isLoaded)
        #expect(model.message?.key == "error.not_a_photo_project")
    }
}

extension PhotoEditorModel {
    /// Two quarter turns committed back to back (for the ordering test).
    func rotateTwice() async -> Bool {
        let first = await commit(.rotate(quarterTurns: 1))
        let second = await commit(.rotate(quarterTurns: 2))
        return first && second
    }
}

/// The photo-state answer of the real backend for a project of kind mixed.
struct NotAPhotoProject: OperationsService {
    func error() throws -> APIError {
        let response = try JSONDecoder().decode(
            Components.Schemas.ErrorResponse.self, from: PhotoSamples.data("photo_state_not_a_photo_project")
        )
        return APIError(status: 409, response: response)
    }

    func appendOperation(projectID: String, type: String, parameters: Data, baseSequence: Int, clientOperationID: String, authorDevice: String?) throws -> ProjectOperation { throw try error() }
    func undoOperation(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) throws -> ProjectOperation { throw try error() }
    func redoOperation(projectID: String, baseSequence: Int, clientOperationID: String, authorDevice: String?) throws -> ProjectOperation { throw try error() }
    func photoState(projectID: String) throws -> PhotoStateResponse { throw try error() }
}
