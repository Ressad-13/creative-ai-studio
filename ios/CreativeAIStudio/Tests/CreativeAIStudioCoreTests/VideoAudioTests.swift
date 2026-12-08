import CreativeAIStudioAPI
import CreativeAIStudioClient
import CreativeAIStudioCore
import Foundation
import Testing

private func uuid() -> String { UUID().uuidString.lowercased() }

private func json(_ data: Data) throws -> [String: Any] {
    try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
}

@Suite struct VideoOperationTests {
    @Test func validationFollowsTheBackendRules() {
        let clip = uuid(), media = uuid()
        #expect(VideoOperation.clipAdd(clipID: clip, mediaID: media, track: 0, startMs: 0).isValid)
        #expect(!VideoOperation.clipAdd(clipID: clip, mediaID: media, track: 8, startMs: 0).isValid)
        #expect(!VideoOperation.clipAdd(clipID: "x", mediaID: media, track: 0, startMs: 0).isValid)
        #expect(!VideoOperation.clipAdd(clipID: clip, mediaID: media, track: 0, startMs: -1).isValid)
        #expect(!VideoOperation.clipAdd(clipID: clip, mediaID: media, track: 0, startMs: StudioLimits.maxTimeMs + 1).isValid)
        #expect(VideoOperation.clipTrim(clipID: clip, inMs: 0, outMs: 1).isValid)
        #expect(VideoOperation.clipTrim(clipID: clip, inMs: 5, outMs: 5).problems == [.endNotAfterStart("out_ms")])
        #expect(VideoOperation.clipTrim(clipID: clip, inMs: 0, outMs: 0).problems.contains(.outOfRange("out_ms")))
        #expect(VideoOperation.clipMove(clipID: clip).problems == [.empty])
        #expect(VideoOperation.clipSplit(clipID: clip, atMs: 0, newClipID: uuid()).problems == [.outOfRange("at_ms")])
        #expect(VideoOperation.clipSplit(clipID: clip, atMs: 10, newClipID: clip.uppercased()).problems == [.sameClipID])
        #expect(VideoOperation.clipVolume(clipID: clip).problems == [.empty])
        #expect(VideoOperation.clipVolume(clipID: clip, gainDb: 12.5).problems == [.outOfRange("gain_db")])
        #expect(VideoOperation.clipVolume(clipID: clip, gainDb: .nan).problems == [.notFinite("gain_db")])
        #expect(VideoOperation.clipVolume(clipID: clip, muted: true).isValid)
        #expect(throws: StudioOperationError.self) { try VideoOperation.clipMove(clipID: clip).parametersJSON() }
    }

    @Test func parametersHaveExactlyTheBackendKeys() throws {
        let clip = uuid(), media = uuid()
        let add = try json(VideoOperation.clipAdd(clipID: clip.uppercased(), mediaID: media, track: 1, startMs: 250).parametersJSON())
        #expect(Set(add.keys) == ["clip_id", "media_id", "track", "start_ms", "in_ms", "out_ms"])
        #expect(add["clip_id"] as? String == clip)  // lowercased like the server's ids
        #expect(add["out_ms"] is NSNull)
        let trim = try json(VideoOperation.clipTrim(clipID: clip, inMs: 10, outMs: nil).parametersJSON())
        #expect(Set(trim.keys) == ["clip_id", "in_ms", "out_ms"])  // out_ms required (null), start_ms omitted
        #expect(trim["out_ms"] is NSNull)
        let move = try json(VideoOperation.clipMove(clipID: clip, startMs: 9).parametersJSON())
        #expect(Set(move.keys) == ["clip_id", "start_ms"])
        let volume = try json(VideoOperation.clipVolume(clipID: clip, muted: false).parametersJSON())
        #expect(Set(volume.keys) == ["clip_id", "muted"])
        let raw = String(decoding: try VideoOperation.clipVolume(clipID: clip, muted: true).parametersJSON(), as: UTF8.self)
        #expect(raw.contains(#""muted":true"#))  // a JSON boolean (strict validation)
    }

    @Test func localReplayGivesTheRealServerState() throws {
        // The operations the capture script sent, read back from the server's answers.
        let add = try StudioSamples.parameters("video_clip_add_created")
        let trim = try StudioSamples.parameters("video_clip_trim_created")
        let split = try StudioSamples.parameters("video_clip_split_created")
        let volume = try StudioSamples.parameters("video_clip_volume_created")
        var state = VideoEditState.empty
        state = state.applying(.clipAdd(
            clipID: add["clip_id"] as! String, mediaID: add["media_id"] as! String, track: add["track"] as! Int,
            startMs: add["start_ms"] as! Int, inMs: add["in_ms"] as? Int ?? 0, outMs: add["out_ms"] as? Int
        ))
        state = state.applying(.clipTrim(clipID: trim["clip_id"] as! String, inMs: trim["in_ms"] as! Int, outMs: trim["out_ms"] as? Int))
        state = state.applying(.clipSplit(
            clipID: split["clip_id"] as! String, atMs: split["at_ms"] as! Int, newClipID: split["new_clip_id"] as! String
        ))
        state = state.applying(.clipVolume(clipID: volume["clip_id"] as! String, gainDb: volume["gain_db"] as? Double, muted: volume["muted"] as? Bool))

        let server = try VideoStateSnapshot(StudioSamples.decode(VideoStateResponse.self, "video_state"))
        #expect(state == server.state)
        #expect(state.durationMs == 8000)
        #expect(server.headSequence == 4)
        // The body also decodes directly into the Codable state.
        #expect(try JSONDecoder().decode(VideoEditState.self, from: PhotoSamples.data("video_state")) == server.state)
    }

    @Test func operationsThatCannotApplyChangeNothing() {
        let clip = uuid(), media = uuid()
        let state = VideoEditState.empty.applying(.clipAdd(clipID: clip, mediaID: media, track: 0, startMs: 0, inMs: 0, outMs: 1000))
        #expect(state.applying(.clipAdd(clipID: clip, mediaID: media, track: 1, startMs: 0)) == state)
        #expect(state.applying(.clipRemove(clipID: uuid())) == state)
        #expect(state.applying(.clipSplit(clipID: clip, atMs: 1000, newClipID: uuid())) == state)  // not strictly inside
        #expect(state.refusal(of: .clipSplit(clipID: clip, atMs: 1000, newClipID: uuid()))?.key == "video.time_outside_clip")
        #expect(state.refusal(of: .clipMove(clipID: uuid(), track: 1))?.key == "video.clip_not_found")
        #expect(state.refusal(of: .clipAdd(clipID: clip, mediaID: media, track: 0, startMs: 0))?.key == "video.clip_already_exists")
        // Open-ended clips: unknown duration.
        let open = state.applying(.clipAdd(clipID: uuid(), mediaID: media, track: 1, startMs: 0))
        #expect(open.durationMs == nil)
        #expect(VideoEditState.empty.durationMs == 0)
    }

    @Test func clipsAreOrderedLikeTheServer() {
        let a = "00000000-0000-4000-8000-000000000002", b = "00000000-0000-4000-8000-000000000001"
        let media = uuid()
        var state = VideoEditState.empty
        state = state.applying(.clipAdd(clipID: a, mediaID: media, track: 1, startMs: 0))
        state = state.applying(.clipAdd(clipID: b, mediaID: media, track: 0, startMs: 500))
        state = state.applying(.clipAdd(clipID: uuid(), mediaID: media, track: 0, startMs: 0))
        #expect(state.clips.map(\.track) == [0, 0, 1])
        #expect(state.clips[1].clipID == b)
        state = state.applying(.clipMove(clipID: a, track: 0, startMs: 500))
        #expect(state.clips[1].clipID == b && state.clips[2].clipID == a)  // same start: by clip id
    }
}

@Suite @MainActor struct VideoEditorTests {
    func loaded(_ backend: FakeLogBackend<VideoEditState>) async -> VideoEditorModel {
        let model = VideoEditorModel(projectID: "p", backend: backend)
        await model.load()
        return model
    }

    @Test func editsAreOptimisticAndCommittedWithAClientOperationID() async {
        let backend = FakeLogBackend<VideoEditState>()
        let model = await loaded(backend)
        let media = uuid()
        #expect(await model.appendClip(mediaID: media, clipID: "11111111-1111-4111-8111-111111111111"))
        #expect(model.state.clips.count == 1)
        #expect(model.headSequence == 1)
        #expect(await model.commit(.clipTrim(clipID: "11111111-1111-4111-8111-111111111111", inMs: 0, outMs: 4000)))
        #expect(await model.appendClip(mediaID: media))
        #expect(model.state.clips.last?.startMs == 4000)  // placed after the first clip
        #expect(await model.split(track: 0, atTimeline: 1000, newClipID: uuid()))
        #expect(model.state.clips.count == 3)
        #expect(model.state.clips[0].outMs == 1000 && model.state.clips[1].inMs == 1000)
        #expect(await backend.state == model.committed)
        let ids = await backend.calls.map(\.clientOperationID)
        #expect(Set(ids).count == ids.count)
        #expect(await model.split(track: 3, atTimeline: 0) == false)
        #expect(model.message?.key == "video.no_clip_here")
    }

    @Test func aRefusedEditIsCheckedLocallyFirst() async {
        let backend = FakeLogBackend<VideoEditState>()
        let model = await loaded(backend)
        #expect(await model.commit(.clipRemove(clipID: uuid())) == false)
        #expect(model.message?.key == "video.clip_not_found")
        #expect(!model.preview(.clipVolume(clipID: uuid(), gainDb: 20)))
        #expect(model.message?.key == "video.invalid_value")
        #expect(await backend.calls.isEmpty)
    }

    @Test func aConflictReloadsAndDropsAnEditThatNoLongerApplies() async {
        let backend = FakeLogBackend<VideoEditState>()
        let model = await loaded(backend)
        let clip = uuid()
        await model.commit(.clipAdd(clipID: clip, mediaID: uuid(), track: 0, startMs: 0))
        await backend.editFromAnotherDevice(.clipRemove(clipID: clip))
        #expect(await model.commit(.clipMove(clipID: clip, startMs: 500)) == false)
        #expect(model.message?.key == "video.clip_not_found")
        #expect(model.state.clips.isEmpty)
        #expect(model.headSequence == 2)

        // A conflict with an edit that still applies: resent once with the same id.
        let other = uuid()
        await backend.editFromAnotherDevice(.clipAdd(clipID: other, mediaID: uuid(), track: 2, startMs: 0))
        #expect(await model.commit(.clipAdd(clipID: uuid(), mediaID: uuid(), track: 0, startMs: 0)))
        let calls = await backend.calls
        #expect(calls[calls.count - 1].clientOperationID == calls[calls.count - 2].clientOperationID)
        #expect(model.state.clips.count == 2)
    }

    @Test func undoRedoAndRetryGoThroughTheSharedEditor() async {
        let backend = FakeLogBackend<VideoEditState>()
        let model = await loaded(backend)
        let clip = uuid()
        await model.commit(.clipAdd(clipID: clip, mediaID: uuid(), track: 0, startMs: 0))
        await backend.setLoseNextAnswer()
        #expect(await model.commit(.clipVolume(clipID: clip, muted: true)) == false)
        #expect(model.failedOperation == .clipVolume(clipID: clip, muted: true))
        #expect(await model.retryFailedCommit())
        #expect(await backend.effective.count == 2)  // stored once
        #expect(model.state.clips[0].muted)

        await model.undo()
        #expect(model.state.clips[0].muted == false)
        #expect(model.canRedo)
        await model.redo()
        #expect(model.state.clips[0].muted)
        await model.undo()
        await model.undo()
        #expect(model.state.clips.isEmpty)
        await model.undo()
        #expect(model.message?.key == "error.nothing_to_undo")
    }

    @Test func otherProjectKindsAndNewerContractsAreReported() async throws {
        struct States: StudioStatesService {
            let video: VideoStateResponse?
            func videoState(projectID: String) throws -> VideoStateResponse {
                if let video { return video }
                let body = try StudioSamples.decode(Components.Schemas.ErrorResponse.self, "video_state_not_a_video_project")
                throw APIError(status: 409, response: body)
            }
            func audioState(projectID: String) throws -> AudioStateResponse {
                let body = try StudioSamples.decode(Components.Schemas.ErrorResponse.self, "audio_state_not_an_audio_project")
                throw APIError(status: 409, response: body)
            }
            func operationCatalog() throws -> OperationCatalog { try StudioSamples.decode(OperationCatalog.self, "operation_catalog") }
        }
        let video = VideoEditorModel(projectID: "p", backend: APIOperationLog.video(operations: RecordingOperations(), states: States(video: nil)))
        await video.load()
        #expect(!video.isLoaded)
        #expect(video.message?.key == "error.not_a_video_project")

        let audio = AudioEditorModel(projectID: "p", backend: APIOperationLog.audio(operations: RecordingOperations(), states: States(video: nil)))
        await audio.load()
        #expect(audio.message?.key == "error.not_an_audio_project")

        var newer = try StudioSamples.decode(VideoStateResponse.self, "video_state")
        newer.schemaVersion = 2
        let future = VideoEditorModel(projectID: "p", backend: APIOperationLog.video(operations: RecordingOperations(), states: States(video: newer)))
        await future.load()
        #expect(future.message?.key == "video.unsupported_version")
    }

    @Test func theAPIBackendSendsTheVideoOperation() async throws {
        struct States: StudioStatesService {
            func videoState(projectID: String) throws -> VideoStateResponse { try StudioSamples.decode(VideoStateResponse.self, "video_state") }
            func audioState(projectID: String) throws -> AudioStateResponse { try StudioSamples.decode(AudioStateResponse.self, "audio_state") }
            func operationCatalog() throws -> OperationCatalog { try StudioSamples.decode(OperationCatalog.self, "operation_catalog") }
        }
        let operations = RecordingOperations()
        let model = VideoEditorModel(projectID: "p", backend: APIOperationLog.video(operations: operations, states: States()))
        await model.load()
        #expect(model.headSequence == 4)
        let clip = try #require(model.state.clips.first)
        #expect(await model.commit(.clipMove(clipID: clip.clipID, track: 3)))
        let sent = try #require(await operations.appended.first)
        #expect(sent.type == "video.clip_move")
        #expect(sent.base == 4)
        #expect(try json(sent.parameters)["track"] as? Int == 3)
    }
}

@Suite struct AudioOperationTests {
    @Test func validationFollowsTheBackendRules() {
        #expect(AudioOperation.gain(12).isValid && !AudioOperation.gain(12.01).isValid && !AudioOperation.gain(.infinity).isValid)
        #expect(AudioOperation.fade().problems == [.empty])
        #expect(AudioOperation.fade(fadeOutMs: 600_000).isValid && !AudioOperation.fade(fadeInMs: 600_001).isValid)
        #expect(AudioOperation.trim(inMs: 0, outMs: nil).isValid)
        #expect(AudioOperation.trim(inMs: 10, outMs: 10).problems == [.endNotAfterStart("out_ms")])
        #expect(AudioOperation.regionSet(regionID: uuid(), startMs: 5, endMs: 4).problems == [.endNotAfterStart("end_ms")])
        #expect(AudioOperation.regionSet(regionID: uuid(), startMs: 0, endMs: 1, label: String(repeating: "é", count: 100)).isValid)
        #expect(AudioOperation.regionSet(regionID: uuid(), startMs: 0, endMs: 1, label: String(repeating: "a", count: 101)).problems == [.labelTooLong])
        #expect(AudioOperation.regionSet(regionID: uuid(), startMs: 0, endMs: 1, label: "  " + String(repeating: "a", count: 100) + " ").isValid)
        #expect(!AudioOperation.source(mediaID: "nope").isValid)
    }

    @Test func parametersHaveExactlyTheBackendKeys() throws {
        let trim = try json(AudioOperation.trim(inMs: 0, outMs: nil).parametersJSON())
        #expect(Set(trim.keys) == ["in_ms", "out_ms"] && trim["out_ms"] is NSNull)
        let fade = try json(AudioOperation.fade(fadeInMs: 300).parametersJSON())
        #expect(Set(fade.keys) == ["fade_in_ms"])
        let region = try json(AudioOperation.regionSet(regionID: uuid(), startMs: 0, endMs: 9, label: "   ").parametersJSON())
        #expect(Set(region.keys) == ["region_id", "start_ms", "end_ms"])  // an empty label is no label
    }

    @Test func localReplayGivesTheRealServerState() throws {
        let source = try StudioSamples.parameters("audio_source_created")
        let gain = try StudioSamples.parameters("audio_gain_created")
        let fade = try StudioSamples.parameters("audio_fade_created")
        let trim = try StudioSamples.parameters("audio_trim_created")
        let region = try StudioSamples.parameters("audio_region_set_created")
        var state = AudioEditState.empty
        state = state.applying(.source(mediaID: source["media_id"] as! String))
        state = state.applying(.gain(gain["gain_db"] as! Double))
        state = state.applying(.fade(fadeInMs: fade["fade_in_ms"] as? Int, fadeOutMs: fade["fade_out_ms"] as? Int))
        state = state.applying(.trim(inMs: trim["in_ms"] as! Int, outMs: trim["out_ms"] as? Int))
        state = state.applying(.regionSet(
            regionID: region["region_id"] as! String, startMs: region["start_ms"] as! Int, endMs: region["end_ms"] as! Int,
            label: region["label"] as? String
        ))
        let server = try AudioStateSnapshot(StudioSamples.decode(AudioStateResponse.self, "audio_state"))
        #expect(state == server.state)
        #expect(server.state.regions.first?.label == "Intro")
        #expect(try JSONDecoder().decode(AudioEditState.self, from: PhotoSamples.data("audio_state")) == server.state)
    }

    @Test func fieldsAreAbsoluteAndRegionsReplaceable() {
        let id = uuid()
        var state = AudioEditState.empty.applying(.fade(fadeInMs: 100, fadeOutMs: 200))
        state = state.applying(.fade(fadeOutMs: 50))
        #expect(state.fade == .init(fadeInMs: 100, fadeOutMs: 50))
        state = state.applying(.regionSet(regionID: id, startMs: 9, endMs: 10, label: "b"))
        state = state.applying(.regionSet(regionID: uuid(), startMs: 1, endMs: 2))
        state = state.applying(.regionSet(regionID: id.uppercased(), startMs: 0, endMs: 5, label: " a "))
        #expect(state.regions.count == 2)
        #expect(state.regions.first?.label == "a" && state.regions.first?.startMs == 0)
        #expect(state.applying(.regionRemove(regionID: uuid())) == state)
        #expect(state.refusal(of: .regionRemove(regionID: uuid()))?.key == "audio.region_not_found")
        #expect(state.applying(.trim(inMs: 0, outMs: nil)).trim.isTrimmed == false)
    }
}

@Suite @MainActor struct AudioEditorTests {
    @Test func editsUndoAndConflicts() async {
        let backend = FakeLogBackend<AudioEditState>()
        let model = AudioEditorModel(projectID: "p", backend: backend)
        await model.load()
        #expect(model.preview(.gain(-3)))
        #expect(model.state.gainDb == -3 && model.committed.gainDb == 0)
        model.cancelPreview()
        #expect(model.state.gainDb == 0)
        #expect(await model.commit(.gain(-3)))
        #expect(await model.addRegion(startMs: 0, endMs: 1000, label: "Intro"))
        await backend.editFromAnotherDevice(.gain(6))
        #expect(await model.commit(.fade(fadeInMs: 250)))
        #expect(model.state.gainDb == 6)  // the other device's absolute value, then this edit
        #expect(model.state.fade.fadeInMs == 250)
        await model.undo()
        #expect(model.state.fade.fadeInMs == 0)
        #expect(await backend.state == model.committed)
    }
}

@Suite @MainActor struct GenericEditorTests {
    @Test func photoUsesTheSharedEditor() async {
        let backend = FakePhotoBackend()
        let model = PhotoEditorModel(projectID: "p", service: backend)
        await model.load()
        #expect(await model.commit(.adjust([.exposure: 1])))
        #expect(model.editor.committed.adjust.exposure == 1)
        model.message = UserMessage(key: "k", text: "t")
        #expect(model.editor.message?.key == "k")
    }
}
