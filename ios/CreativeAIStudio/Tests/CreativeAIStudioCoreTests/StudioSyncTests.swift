import CreativeAIStudioAPI
import CreativeAIStudioClient
import CreativeAIStudioCore
import Foundation
import Testing

@Suite struct PhotoOperationDecodingTests {
    @Test func everyOperationRoundTripsThroughItsParameters() throws {
        let operations: [PhotoOperation] = [
            .source(mediaID: "5f0c6f9e-8d0a-4c55-9b7e-2a4c1d3e9f10"),
            .adjust([.exposure: 0.7, .temperature: -20, .tint: 5]),
            .crop(.init(x: 0.1, y: 0.2, width: 0.8, height: 0.6, aspectRatio: "4:3")),
            .crop(.full),
            .rotate(quarterTurns: 1, angle: -2.5),
            .rotate(angle: 3),
            .flip(horizontal: true),
            .flip(horizontal: false, vertical: true),
        ]
        for operation in operations {
            let decoded = PhotoOperation(type: operation.type, parametersJSON: try operation.parametersJSON())
            #expect(decoded == operation)
        }
    }

    @Test func readsTheCapturedBackendParameters() throws {
        // Real responses of the backend (Samples of the API package).
        for name in ["photo_adjust_created", "photo_crop_created", "photo_rotate_created", "photo_flip_created"] {
            let operation = try StudioSamples.decode(ProjectOperation.self, name)
            let entry = try HistoryEntry(operation)
            #expect(PhotoOperation(type: entry.type, parametersJSON: entry.parameters) != nil, "\(name)")
        }
    }

    @Test func refusesWhatTheBackendRefuses() {
        func decode(_ type: String, _ json: String) -> PhotoOperation? {
            PhotoOperation(type: type, parametersJSON: Data(json.utf8))
        }
        #expect(decode("photo.adjust", #"{"exposure": 9}"#) == nil)  // out of range
        #expect(decode("photo.adjust", #"{"exposure": true}"#) == nil)  // a boolean is not a number
        #expect(decode("photo.adjust", #"{"glow": 3}"#) == nil)  // unknown field
        #expect(decode("photo.adjust", "{}") == nil)  // empty
        #expect(decode("photo.flip", #"{"horizontal": 1}"#) == nil)  // a number is not a boolean
        #expect(decode("photo.rotate", #"{"quarter_turns": 1.5}"#) == nil)
        #expect(decode("photo.crop", #"{"x": 0.5, "y": 0, "width": 0.8, "height": 1}"#) == nil)  // outside
        #expect(decode("photo.curves", #"{"points": []}"#) == nil)  // not registered
        #expect(decode("video.clip_trim", "{}") == nil)
        #expect(decode("photo.adjust", "[]") == nil)
    }
}

@Suite struct PhotoAdjustmentPanelTests {
    @Test func sectionsCoverEveryAdjustFieldOnce() {
        let fields = PhotoAdjustmentSection.all.flatMap(\.fields)
        #expect(fields.count == PhotoEditState.Adjustments.Field.allCases.count)
        #expect(Set(fields) == Set(PhotoEditState.Adjustments.Field.allCases))
        #expect(PhotoAdjustmentSection.section(.whiteBalance).fields == [.temperature, .tint])
        #expect(PhotoAdjustmentSection.section(.toneLevels).fields.contains(.blacks))
    }

    @Test func resettingASectionIsOneAdjustOfItsChangedFields() throws {
        var state = PhotoEditState.neutral
        state.adjust.temperature = 30
        state.adjust.exposure = 1
        let whiteBalance = PhotoAdjustmentSection.section(.whiteBalance)
        #expect(whiteBalance.resetOperation(from: state) == .adjust([.temperature: 0]))
        #expect(!whiteBalance.isNeutral(in: state))
        #expect(PhotoAdjustmentSection.section(.color).resetOperation(from: state) == nil)
        let reset = state.applying(try #require(whiteBalance.resetOperation(from: state)))
        #expect(reset.adjust.temperature == 0 && reset.adjust.exposure == 1)
    }

    @Test func valuesAreFormattedAndSteppedForVoiceOver() {
        typealias Field = PhotoEditState.Adjustments.Field
        #expect(Field.exposure.formatted(0.7) == "+0.7 EV")
        #expect(Field.exposure.formatted(-1.25) == "-1.2 EV" || Field.exposure.formatted(-1.25) == "-1.3 EV")
        #expect(Field.exposure.formatted(0) == "0 EV")
        #expect(Field.contrast.formatted(12.4) == "+12")
        #expect(Field.contrast.formatted(-30) == "-30")
        #expect(Field.exposure.stepped(0.7, by: 1) == 0.8)
        #expect(Field.exposure.stepped(4.95, by: 1) == 5)
        #expect(Field.tint.stepped(-100, by: -1) == -100)
        #expect(Field.tint.stepped(10, by: 5) == 15)
    }

    @Test func curvesAndHSLAreOfferedOnlyWhenTheServerRegistersThem() {
        #expect(!PhotoCapabilities.unknown.isKnown)
        #expect(PhotoCapabilities.unknown.missingStandardTypes.isEmpty)
        for feature in PhotoAdvancedFeature.allCases {
            #expect(!PhotoCapabilities.unknown.isAvailable(feature))
            #expect(PhotoCapabilities.unknown.unavailableMessage(feature)?.key == "photo.feature_not_available")
        }
        // A server that registers photo.curves: this app does not know its parameters yet.
        let newer = PhotoCapabilities(catalogTypes: Array(PhotoOperation.registeredTypes) + ["photo.curves", "video.clip_add"])
        #expect(!newer.isAvailable(.curves))
        #expect(newer.unavailableMessage(.curves)?.key == "photo.feature_needs_update")
        #expect(newer.unavailableMessage(.hsl)?.key == "photo.feature_not_available")
        #expect(newer.missingStandardTypes.isEmpty)
        #expect(!newer.registeredTypes.contains("video.clip_add"))
        // An older server without photo.flip: the flip tool is disabled.
        let older = PhotoCapabilities(catalogTypes: ["photo.source", "photo.adjust", "photo.crop", "photo.rotate"])
        #expect(older.missingStandardTypes == ["photo.flip"])
    }

    @MainActor @Test func theEditorDisablesToolsTheServerDoesNotRegister() async {
        let model = PhotoEditorModel(projectID: "p", service: FakePhotoBackend())
        let flip = model.tools.tool(id: "flip")!
        #expect(model.isEnabled(flip))
        model.setCapabilities(PhotoCapabilities(catalogTypes: ["photo.source", "photo.adjust"]))
        #expect(!model.isEnabled(flip))
        #expect(model.isEnabled(model.tools.tool(id: "exposure")!))
    }

    @MainActor @Test func resetSectionAndResetAllAreUndoableEdits() async {
        let backend = FakePhotoBackend()
        let model = PhotoEditorModel(projectID: "p", service: backend)
        await model.load()
        await model.commit(.adjust([.temperature: 25, .tint: -10, .saturation: 40]))
        await model.commit(.rotate(quarterTurns: 2))
        #expect(await model.reset(PhotoAdjustmentSection.section(.whiteBalance)))
        #expect(model.state.adjust.temperature == 0 && model.state.adjust.tint == 0)
        #expect(model.state.adjust.saturation == 40)
        #expect(!(await model.reset(PhotoAdjustmentSection.section(.whiteBalance))))  // already neutral
        await model.resetAll()
        #expect(model.state.isNeutral)
        #expect(await backend.calls.count == 5)  // 2 edits, 1 section reset, adjust + rotate resets
    }
}

@Suite struct OperationOutboxTests {
    func entry(_ operation: PhotoOperation, id: String, base: Int, project: String = "p1") throws -> PendingOperation {
        PendingOperation(
            clientOperationID: id, projectID: project, type: operation.type, parameters: try operation.parametersJSON(),
            baseSequence: base, authorDevice: "iPhone"
        )
    }

    @Test func entriesSurviveARelaunch() async throws {
        let file = temporaryDirectory().appendingPathComponent("outbox.json")
        let server = FakeOperationLogServer()
        let first = OperationOutbox(store: FileOutboxStore(file: file), operations: server)
        try await first.enqueue(entry(.adjust([.exposure: 1]), id: "a", base: 0))
        try await first.enqueue(entry(.flip(horizontal: true), id: "b", base: 0, project: "p2"))
        let reopened = OperationOutbox(store: FileOutboxStore(file: file), operations: server)
        #expect(await reopened.all.map(\.clientOperationID) == ["a", "b"])
        #expect(await reopened.projectIDs == ["p1", "p2"])
        #expect(await reopened.count(projectID: "p1") == 1)
        try await reopened.discard(projectID: "p2")
        #expect(await OperationOutbox(store: FileOutboxStore(file: file), operations: server).all.count == 1)
    }

    @Test func sendsInOrderEachOnTheNewHead() async throws {
        let server = FakeOperationLogServer()
        let outbox = OperationOutbox(store: MemoryOutboxStore(), operations: server)
        try await outbox.enqueue(entry(.adjust([.exposure: 1]), id: "a", base: 0))
        try await outbox.enqueue(entry(.adjust([.contrast: 10]), id: "b", base: 0))
        try await outbox.enqueue(entry(.crop(.full), id: "c", base: 0))
        let result = await outbox.synchronize(projectID: "p1")
        #expect(result.isComplete)
        #expect(result.sent.map(\.clientOperationID) == ["a", "b", "c"])
        #expect(result.sent.map(\.sequence) == [1, 2, 3])
        #expect(await server.requests.map(\.base) == [0, 1, 2])
        #expect(await outbox.all.isEmpty)
    }

    @Test func aConflictIsRetriedOnTheServersHead() async throws {
        let server = FakeOperationLogServer()
        try await server.editFromAnotherDevice(.adjust([.saturation: 20]))
        try await server.editFromAnotherDevice(.flip(vertical: true))
        let outbox = OperationOutbox(store: MemoryOutboxStore(), operations: server)
        try await outbox.enqueue(entry(.adjust([.exposure: 1]), id: "a", base: 0))
        let result = await outbox.synchronize(projectID: "p1")
        #expect(result.isComplete)
        #expect(result.sent.first?.sequence == 3)
        #expect(await server.requests.map(\.base) == [0, 2])
        #expect(await server.requests.map(\.id) == ["a", "a"])  // the same client_operation_id
    }

    @Test func aServerThatKeepsMovingLeavesTheEntryForLater() async throws {
        let server = FakeOperationLogServer()
        await server.setCompetingEdits(1)
        let outbox = OperationOutbox(store: MemoryOutboxStore(), operations: server, maxConflictRetries: 2)
        try await outbox.enqueue(entry(.adjust([.exposure: 1]), id: "a", base: 0))
        let result = await outbox.synchronize(projectID: "p1")
        #expect(result.stoppedBy?.key == "sync.busy")
        #expect(result.remaining == 1)
        #expect(await server.requests.count == 3)
        #expect(await outbox.all.first?.baseSequence == 3)  // moved to the last known head
    }

    @Test func offlineStopsAndKeepsTheOrder() async throws {
        let server = FakeOperationLogServer()
        await server.setReachable(false)
        let outbox = OperationOutbox(store: MemoryOutboxStore(), operations: server)
        try await outbox.enqueue(entry(.adjust([.exposure: 1]), id: "a", base: 0))
        try await outbox.enqueue(entry(.adjust([.exposure: 2]), id: "b", base: 0))
        let offline = await outbox.synchronize(projectID: "p1")
        #expect(offline.stoppedBy?.key == "error.offline")
        #expect(offline.remaining == 2)
        #expect(await server.requests.count == 1)  // stops at the first failure
        await server.setReachable(true)
        let online = await outbox.synchronize(projectID: "p1")
        #expect(online.sent.map(\.clientOperationID) == ["a", "b"])
        let state = try await server.snapshot("p1").state
        #expect(state.adjust.exposure == 2)
    }

    @Test func aLostAnswerIsNotStoredTwice() async throws {
        let server = FakeOperationLogServer()
        await server.setLoseNextAnswer()
        let outbox = OperationOutbox(store: MemoryOutboxStore(), operations: server)
        try await outbox.enqueue(entry(.adjust([.exposure: 1]), id: "a", base: 0))
        let first = await outbox.synchronize(projectID: "p1")
        #expect(first.remaining == 1)  // the answer was lost: kept
        let second = await outbox.synchronize(projectID: "p1")
        #expect(second.sent.map(\.sequence) == [1])
        #expect(await server.log.count == 1)  // the server replayed the stored operation
    }

    @Test func refusalsAreRemovedAndReportedAndAnEndedSessionKeepsEdits() async throws {
        let server = FakeOperationLogServer()
        await server.setTrashed(true)
        let outbox = OperationOutbox(store: MemoryOutboxStore(), operations: server)
        try await outbox.enqueue(entry(.adjust([.exposure: 1]), id: "a", base: 0))
        try await outbox.enqueue(entry(.adjust([.exposure: 2]), id: "b", base: 0))
        let result = await outbox.synchronize(projectID: "p1")
        #expect(result.rejected.map(\.operation.clientOperationID) == ["a", "b"])
        #expect(result.rejected.first?.message.key == "error.project_in_trash")
        #expect(result.stoppedBy == nil && result.remaining == 0)
        #expect(await outbox.all.isEmpty)

        #expect(OperationOutbox.isTemporary(APIError(status: 401, code: .unauthorized, message: "")))
        #expect(OperationOutbox.isTemporary(APIError(status: 503, code: .internalError, message: "")))
        #expect(OperationOutbox.isTemporary(URLError(.timedOut)))
        #expect(!OperationOutbox.isTemporary(APIError(status: 422, code: .invalidOperationParameters, message: "")))
        #expect(!OperationOutbox.isTemporary(APIError(status: 404, code: .projectNotFound, message: "")))
    }
}

@MainActor @Suite struct OfflineEditorTests {
    @Test func offlineEditsAreKeptShownAndSentWhenTheNetworkReturns() async throws {
        let server = FakeOperationLogServer()
        let outbox = OperationOutbox(store: MemoryOutboxStore(), operations: server)
        let editor = makeSyncedEditor(server: server, outbox: outbox)
        await editor.load()
        #expect(await editor.commit(.adjust([.exposure: 1])))

        await server.setReachable(false)
        #expect(!(await editor.commit(.adjust([.temperature: 20]))))
        #expect(editor.waitingCount == 1)
        #expect(editor.hasWaitingEdits)
        #expect(editor.message?.key == "sync.saved_on_device")
        #expect(editor.failedOperation == nil)
        #expect(editor.state.adjust.temperature == 20)  // still shown
        #expect(editor.committed.adjust.temperature == 0)

        // A second edit while offline queues behind the first.
        #expect(!(await editor.commit(.flip(horizontal: true))))
        #expect(editor.waitingCount == 2)
        #expect(editor.state.flip.horizontal && editor.state.adjust.temperature == 20)

        // Undo needs the server's history.
        await editor.undo()
        #expect(editor.message?.key == "sync.revert_after_sync")

        await server.setReachable(true)
        await editor.synchronize()
        #expect(editor.waitingCount == 0)
        #expect(editor.committed.adjust.temperature == 20 && editor.committed.flip.horizontal)
        #expect(editor.headSequence == 3)
        #expect(editor.message == nil)
        #expect(await server.log.map(\.type) == ["photo.adjust", "photo.adjust", "photo.flip"])
        #expect(await outbox.all.isEmpty)
    }

    @Test func aNewEditAfterReconnectionSendsTheWaitingOnesFirst() async throws {
        let server = FakeOperationLogServer()
        let outbox = OperationOutbox(store: MemoryOutboxStore(), operations: server)
        let editor = makeSyncedEditor(server: server, outbox: outbox)
        await editor.load()
        await server.setReachable(false)
        await editor.commit(.adjust([.exposure: 1]))
        await server.setReachable(true)
        #expect(await editor.commit(.adjust([.exposure: 2])))
        #expect(await server.log.count == 2)
        #expect(editor.committed.adjust.exposure == 2)
        #expect(editor.waitingCount == 0)
    }

    @Test func editsFromAPreviousLaunchAreSentOnLoad() async throws {
        let server = FakeOperationLogServer()
        let store = MemoryOutboxStore()
        store.items = [PendingOperation(
            clientOperationID: "left-over", projectID: "p1", type: "photo.rotate",
            parameters: try PhotoOperation.rotate(quarterTurns: 1).parametersJSON(), baseSequence: 0, authorDevice: "iPhone"
        )]
        try await server.editFromAnotherDevice(.adjust([.vibrance: 15]))  // the web edited meanwhile
        let outbox = OperationOutbox(store: store, operations: server)
        let editor = makeSyncedEditor(server: server, outbox: outbox)
        await editor.load()
        #expect(editor.committed.rotation.quarterTurns == 1)
        #expect(editor.committed.adjust.vibrance == 15)
        #expect(editor.headSequence == 2)
        #expect(store.items.isEmpty)
    }

    @Test func anOfflineEditRefusedLaterIsReported() async throws {
        let server = FakeOperationLogServer()
        let outbox = OperationOutbox(store: MemoryOutboxStore(), operations: server)
        let editor = makeSyncedEditor(server: server, outbox: outbox)
        await editor.load()
        await server.setReachable(false)
        await editor.commit(.adjust([.exposure: 1]))
        await server.setReachable(true)
        await server.setTrashed(true)  // trashed on another device meanwhile
        await editor.synchronize()
        #expect(editor.waitingCount == 0)
        #expect(editor.message?.key == "sync.edit_rejected")
        #expect(editor.state.adjust.exposure == 0)  // no longer shown: it is not on the server
    }

    @Test func withoutAnOutboxTheManualRetryStays() async throws {
        let server = FakeOperationLogServer()
        let editor = makeSyncedEditor(server: server, outbox: nil)
        await editor.load()
        await server.setReachable(false)
        await editor.commit(.adjust([.exposure: 1]))
        #expect(editor.failedOperation == .adjust([.exposure: 1]))
        #expect(editor.waitingCount == 0)
    }

    @Test func effectiveSequencesFollowTheState() async throws {
        let server = FakeOperationLogServer()
        let editor = makeSyncedEditor(server: server, outbox: nil)
        await editor.load()
        await editor.commit(.adjust([.exposure: 1]))
        #expect(editor.effectiveSequences == [1])
    }
}

@MainActor @Suite struct ProjectHistoryTests {
    @Test func readsTheLogIncrementallyNewestFirst() async throws {
        let server = FakeOperationLogServer()
        let history = ProjectHistoryModel(projectID: "p1", service: server, pageSize: 2)
        await history.refresh()
        #expect(history.phase == .empty)

        try await server.editFromAnotherDevice(.adjust([.exposure: 0.7, .contrast: 12]))
        try await server.editFromAnotherDevice(.crop(.init(x: 0, y: 0, width: 0.5, height: 0.5, aspectRatio: "1:1")))
        try await server.editFromAnotherDevice(.rotate(quarterTurns: 1))
        await server.appendRevert(to: 2)
        await history.refresh()
        #expect(history.phase == .loaded)
        #expect(history.entries.map(\.sequence) == [1, 2, 3, 4])
        #expect(history.newestFirst.first?.summary == "Back to step 2")
        #expect(history.entries[0].summary == "Exposure +0.7 EV, Contrast +12")
        #expect(history.entries[1].summary == "Crop 1:1")
        #expect(history.entries[2].summary == "Rotate 90°")
        #expect(history.entries[3].revertTarget == 2)

        history.setEffectiveSequences([1, 2, 4])
        #expect(history.isUndone(history.entries[2]))
        #expect(!history.isUndone(history.entries[0]))
        #expect(!history.isUndone(history.entries[3]))  // a revert is never "undone"

        try await server.editFromAnotherDevice(.flip(horizontal: true))
        let before = await server.requests.count
        await history.refresh()
        #expect(history.entries.count == 5)
        #expect(await server.requests.count == before)  // reading does not append
    }

    @Test func aFirstLoadFailureIsAnErrorStateNotAnEmptyOne() async {
        let server = FakeOperationLogServer()
        await server.setReachable(false)
        let history = ProjectHistoryModel(projectID: "p1", service: server)
        await history.refresh()
        #expect(history.phase == .failed(UserMessage.from(URLError(.notConnectedToInternet))))
    }

    @Test func otherNamespacesGetAReadableName() {
        let entry = HistoryEntry(
            sequence: 1, type: "video.clip_trim", parameters: Data("{}".utf8), clientOperationID: "x", authorDevice: nil,
            createdAt: Date()
        )
        #expect(entry.summary == "Clip trim")
        #expect(entry.namespace == "video")
    }
}

@MainActor @Suite struct ListPhaseTests {
    @Test func projectsListPhases() async {
        let empty = ProjectsListModel(service: FakeProjects([]))
        #expect(empty.phase == .idle)
        await empty.refresh()
        #expect(empty.phase == .empty)

        let offline = ProjectsListModel(service: OfflineProjects())
        await offline.refresh()
        #expect(offline.phase == .failed(UserMessage.from(URLError(.notConnectedToInternet))))

        let projects = ProjectsListModel(service: FakeProjects((0..<3).map { makeProject(name: "P\($0)") }), pageSize: 2)
        await projects.refresh()
        #expect(projects.phase == .loaded)
        #expect(projects.canLoadMore)
        await projects.loadMore()
        #expect(projects.projects.count == 3 && !projects.canLoadMore)
    }

    @Test func mediaLibraryPhasesAndKindFilter() async throws {
        let media = FakeMedia()
        let dir = temporaryDirectory()
        let model = MediaLibraryModel(service: media, queue: UploadQueue(file: dir.appendingPathComponent("q.json")), uploadDirectory: dir)
        #expect(model.phase == .idle)
        await model.refresh()
        #expect(model.phase == .empty)
        _ = await media.createMedia(filename: "a.jpg", contentType: "image/jpeg", sizeBytes: 1, checksumSHA256: "x", projectID: nil)
        _ = await media.createMedia(filename: "b.mp4", contentType: "video/mp4", sizeBytes: 1, checksumSHA256: "x", projectID: nil)
        await model.refresh()
        #expect(model.phase == .loaded)
        #expect(model.items(ofKind: .video).map(\.filename) == ["b.mp4"])
        #expect(model.items(ofKind: nil).count == 2)
        #expect(MediaKind(contentType: "AUDIO/wav") == .audio)
        #expect(MediaKind(contentType: "application/pdf") == nil)
    }

    @Test func renameConflictLetsTheUserChoose() async {
        let project = makeProject(name: "Trip")
        let service = FakeProjects([project])
        let detail = ProjectDetailModel(project: project, service: service)
        await service.bumpVersion(of: project.id, name: "Trip (web)")
        #expect(!(await detail.rename(to: "Holiday")))
        #expect(detail.conflict == .init(attemptedName: "Holiday", serverName: "Trip (web)"))
        #expect(detail.project.name == "Trip (web)")
        #expect(await detail.resolveConflict(keepMine: true))
        #expect(detail.project.name == "Holiday")
        #expect(detail.conflict == nil)

        await service.bumpVersion(of: project.id, name: "Other")
        await detail.rename(to: "Mine")
        #expect(await detail.resolveConflict(keepMine: false))
        #expect(detail.project.name == "Other")
    }
}

@MainActor @Suite struct PhotoExportQueueTests {
    let image = FakeExportEncoder.Image(width: 4000, height: 3000)

    @Test func exportsRunInOrderToTheShareSheetAndToPhotos() async throws {
        let library = FakePhotoLibrary()
        let directory = temporaryDirectory()
        let queue = PhotoExportQueue(encoder: FakeExportEncoder(), library: library, directory: directory)
        var state = PhotoEditState.neutral
        state.adjust.exposure = 1
        let shared = queue.enqueue(
            image: image, state: state, projectID: "p", projectName: "Trip / Rome",
            settings: .init(format: .png, maxPixelSize: 2048, destination: .shareSheet)
        )
        let saved = queue.enqueue(
            image: image, state: state, projectID: "p", projectName: "Trip", settings: .init(format: .jpeg, quality: 0.8)
        )
        await queue.waitUntilIdle()
        let first = try #require(queue.jobs.first { $0.id == shared })
        guard case .readyToShare(let url) = first.status else {
            Issue.record("expected a file to share, got \(first.status)")
            return
        }
        #expect(url.lastPathComponent.hasPrefix("Trip-Rome-edited-"))
        #expect(url.pathExtension == "png")
        #expect(try Data(contentsOf: url) == Data("png 2048x1536".utf8))
        #expect(queue.jobs.first { $0.id == saved }?.status == .savedToLibrary)
        #expect(await library.saved == [Data("jpeg 4000x3000".utf8)])
        #expect(queue.jobs.first { $0.id == saved }?.state == state)  // the snapshot exported

        queue.clearFinished()
        #expect(queue.jobs.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: url.path))
    }

    @Test func unsupportedFormatsInvalidSettingsAndDeniedAccessFailHonestly() async {
        let library = FakePhotoLibrary()
        await library.setDenied(true)
        let queue = PhotoExportQueue(encoder: FakeExportEncoder(heicSupported: false), library: library, directory: temporaryDirectory())
        #expect(queue.availableFormats == [.jpeg, .png])
        let heic = queue.enqueue(image: image, state: .neutral, projectID: "p", projectName: "x", settings: .init(format: .heic))
        let bad = queue.enqueue(image: image, state: .neutral, projectID: "p", projectName: "x", settings: .init(quality: 3))
        let denied = queue.enqueue(image: image, state: .neutral, projectID: "p", projectName: "x", settings: .init())
        await queue.waitUntilIdle()
        #expect(queue.jobs.first { $0.id == heic }?.status == .failed(UserMessage.from(PhotoExportError.formatNotSupported(.heic))))
        #expect(queue.jobs.first { $0.id == bad }?.status == .failed(UserMessage.from(PhotoExportError.invalidSettings)))
        #expect(queue.jobs.first { $0.id == denied }?.status == .failed(UserMessage.from(PhotoExportError.photoLibraryDenied)))

        // Access granted in Settings: the failed export is retried with its kept image.
        await library.setDenied(false)
        queue.retry(denied)
        await queue.waitUntilIdle()
        #expect(queue.jobs.first { $0.id == denied }?.status == .savedToLibrary)

        let noLibrary = PhotoExportQueue(encoder: FakeExportEncoder(), library: nil, directory: temporaryDirectory())
        #expect(!noLibrary.canSaveToLibrary)
    }

    @Test func aQueuedExportCanBeCancelled() async {
        let queue = PhotoExportQueue(encoder: FakeExportEncoder(), library: FakePhotoLibrary(), directory: temporaryDirectory())
        let first = queue.enqueue(image: image, state: .neutral, projectID: "p", projectName: "a", settings: .init(destination: .shareSheet))
        let second = queue.enqueue(image: image, state: .neutral, projectID: "p", projectName: "b", settings: .init(destination: .shareSheet))
        queue.cancel(second)  // the worker has not reached it yet (same actor)
        await queue.waitUntilIdle()
        #expect(queue.jobs.first { $0.id == second }?.status == .cancelled)
        if case .readyToShare = queue.jobs.first(where: { $0.id == first })?.status {} else {
            Issue.record("the first export should have finished")
        }
        #expect(queue.activeCount == 0)
    }

    @Test func outputSizeNeverUpscalesAndFileNamesAreSafe() {
        let settings = PhotoExportSettings(maxPixelSize: 1080)
        #expect(settings.outputSize(width: 4000, height: 3000) == (1080, 810))
        #expect(settings.outputSize(width: 3000, height: 4000) == (810, 1080))
        #expect(settings.outputSize(width: 800, height: 600) == (800, 600))
        #expect(PhotoExportSettings().outputSize(width: 10, height: 5) == (10, 5))
        #expect(!PhotoExportSettings(maxPixelSize: 100).isValid)
        #expect(!PhotoExportSettings(quality: .nan).isValid)
        typealias Queue = PhotoExportQueue<FakeExportEncoder>
        #expect(Queue.fileName(projectName: "../../etc", format: .jpeg, id: "abcdef12-3456") == "etc-edited-abcdef12.jpg")
        #expect(Queue.fileName(projectName: "  ", format: .png, id: "1") == "photo-edited-1.png")
        #expect(Queue.fileName(projectName: "Été à Rome", format: .heic, id: "x").hasPrefix("Été-à-Rome-edited-"))
    }
}

@Suite struct TrimRangeTests {
    @Test func pointsStayInsideTheMediaAndInOrder() throws {
        #expect(TrimRange(inMs: 0, outMs: nil, durationMs: nil) == nil)  // unknown duration: no trim
        #expect(TrimRange(inMs: 0, outMs: nil, durationMs: 50) == nil)
        var range = try #require(TrimRange(inMs: 0, outMs: nil, durationMs: 10_000))
        #expect(!range.isTrimmed)
        #expect(range.operationOutMs == nil)
        range.setIn(2_000)
        range.setOut(12_000)  // past the end: kept at the end
        #expect(range.outMs == 10_000 && range.operationOutMs == nil)
        range.setOut(1_000)  // before the in point
        #expect(range.outMs == 2_100)
        range.setIn(5_000)
        #expect(range.inMs == 2_000)
        #expect(range.audioOperation == .trim(inMs: 2_000, outMs: 2_100))
        #expect(range.videoOperation(clipID: "c") == .clipTrim(clipID: "c", inMs: 2_000, outMs: 2_100))
        #expect(range.audioOperation.isValid)
        let clamped = try #require(TrimRange(inMs: 9_990, outMs: 3, durationMs: 10_000))
        #expect(clamped.inMs == 9_900 && clamped.outMs == 10_000)
        #expect(TrimRange.label(65_349) == "1:05.3")
    }
}
