import CreativeAIStudioAPI
import CreativeAIStudioClient
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

/// StudioService's video/audio states, operation catalog, generation, media download and
/// account recovery calls, against responses captured from the real backend.
@Suite struct StudiosServiceTests {
    func service(_ transport: MockTransport) -> StudioService {
        let client = plainClient(transport)
        return StudioService(client: client, publicClient: client, tokens: InMemoryTokenStore())
    }

    func failure(_ work: () async throws -> Void) async -> APIError? {
        do { try await work() } catch let error as APIError { return error } catch { return nil }
        return nil
    }

    @Test func videoStateDecodesClipsWithNullableEnds() async throws {
        let transport = MockTransport(sample: try Sample.named("video_state"))
        let state = try await service(transport).videoState(projectID: "p1")
        #expect(transport.requests.first?.request.path == "/api/v1/projects/p1/video-state")
        #expect(state.schemaVersion == 1)
        #expect(state.headSequence == 4)
        #expect(state.clips.count == 2)
        #expect(state.clips[0].inMs == 1000 && state.clips[0].outMs == 4000)
        #expect(state.clips[1].startMs == 3000 && state.clips[1].gainDb == -6.5)
        #expect(state.durationMs == 8000)

        let empty = try await service(MockTransport(sample: try Sample.named("video_state_empty"))).videoState(projectID: "p")
        #expect(empty.clips.isEmpty && empty.durationMs == 0)

        let error = await failure {
            _ = try await service(MockTransport(sample: try Sample.named("video_state_not_a_video_project"))).videoState(projectID: "p")
        }
        #expect(error?.code == .notAVideoProject)
    }

    @Test func audioStateDecodes() async throws {
        let state = try await service(MockTransport(sample: try Sample.named("audio_state"))).audioState(projectID: "p")
        #expect(state.gainDb == 3.5)
        #expect(state.fade.fadeInMs == 500 && state.fade.fadeOutMs == 0)
        #expect(state.trim.inMs == 2000 && state.trim.outMs == nil)
        #expect(state.regions.first?.label == "Intro")  // stripped by the server
        let error = await failure {
            _ = try await service(MockTransport(sample: try Sample.named("audio_state_not_an_audio_project"))).audioState(projectID: "p")
        }
        #expect(error?.code == .notAnAudioProject)
    }

    @Test func videoOperationErrorsMapToTheirCodes() async throws {
        for (name, code) in [("video_clip_not_found", APIErrorCode.clipNotFound), ("video_time_outside_media", .timeOutsideMedia),
                             ("audio_region_not_found", .regionNotFound)] {
            let error = await failure {
                _ = try await service(MockTransport(sample: try Sample.named(name))).appendOperation(
                    projectID: "p", type: "video.clip_remove", parameters: Data("{}".utf8), baseSequence: 0,
                    clientOperationID: UUID().uuidString, authorDevice: nil
                )
            }
            #expect(error?.code == code)
            #expect(error?.status == 422)
        }
    }

    @Test func operationCatalogListsTheStudioNamespaces() async throws {
        let catalog = try await service(MockTransport(sample: try Sample.named("operation_catalog"))).operationCatalog()
        #expect(catalog.reservedNamespaces == ["history"])
        let namespaces = Dictionary(uniqueKeysWithValues: catalog.namespaces.map { ($0.namespace, $0) })
        #expect(namespaces["video"]?.projectKinds.sorted() == ["mixed", "video"])
        #expect(namespaces["audio"]?.projectKinds.sorted() == ["audio", "mixed"])
        let types = Set(catalog.types.map(\._type))
        for type in ["video.clip_add", "video.clip_trim", "video.clip_move", "video.clip_split", "video.clip_remove",
                     "video.clip_volume", "audio.source", "audio.gain", "audio.fade", "audio.trim", "audio.region_set",
                     "audio.region_remove", "photo.adjust"] {
            #expect(types.contains(type), "\(type)")
        }
    }

    @Test func generationWithoutAnEngine() async throws {
        let capabilities = try await service(MockTransport(sample: try Sample.named("generation_engines"))).generationCapabilities()
        #expect(capabilities.availableKinds.isEmpty && capabilities.engines.isEmpty)
        let page = try await service(MockTransport(sample: try Sample.named("generation_list")))
            .listGenerations(projectID: nil, limit: 10, cursor: nil)
        #expect(page.items.isEmpty && page.nextCursor == nil)

        let transport = MockTransport(sample: try Sample.named("generation_engine_unavailable"))
        let request = GenerationRequest.image(.init(prompt: "A lighthouse", kind: .image))
        let error = await failure { _ = try await service(transport).createGeneration(request, idempotencyKey: "key-1") }
        #expect(error?.status == 503)
        #expect(error?.code == .generationEngineUnavailable)
        let sent = try #require(transport.requests.first)
        #expect(sent.request.headerFields[HTTPField.Name("Idempotency-Key")!] == "key-1")
        let body = try #require(try JSONSerialization.jsonObject(with: sent.body ?? Data()) as? [String: Any])
        #expect(body["kind"] as? String == "image")
        #expect(body["prompt"] as? String == "A lighthouse")
    }

    @Test func downloadFollowsTheSignedLinkWithoutToken() async throws {
        let linkSample = try Sample.named("media_download_link")
        let bytes = Data([0xFF, 0xD8, 0xFF, 0x00])
        let transport = MockTransport { request in
            if request.request.path?.hasSuffix("/download") == true { return linkSample.response }
            var fields = HTTPFields()
            fields[.contentType] = "application/octet-stream"
            return (HTTPResponse(status: .ok, headerFields: fields), HTTPBody(bytes))
        }
        let studio = service(transport)
        let link = try await studio.downloadLink(mediaID: "m")
        let signed = try #require(SignedFileURL(link.url))
        let data = try await studio.download(link, maxBytes: 1024)
        #expect(data == bytes)
        let file = try #require(transport.requests.last)
        #expect(file.request.path?.hasPrefix("/api/v1/media/\(signed.mediaID)/file?") == true)
        #expect(file.request.path?.contains("signature=\(signed.signature)") == true)
        #expect(file.authorization == nil)

        let tooLarge = await failure { _ = try await studio.download(link, maxBytes: 2) }
        #expect(tooLarge?.code == .fileTooLarge)
        #expect(SignedFileURL("http://h/api/v1/media/m/thumbnail/file?expires=1&signature=s") == nil)
    }

    @Test func accountRecoveryCalls() async throws {
        let transport = MockTransport { request in
            switch request.request.path {
            case "/api/v1/auth/password-reset": return jsonResponse(202, "{}")
            case "/api/v1/auth/password-reset/confirm":
                return jsonResponse(400, #"{"error":{"code":"invalid_token","message":"The link is invalid or has expired."}}"#)
            default: return (HTTPResponse(status: .noContent), nil)
            }
        }
        let studio = service(transport)
        try await studio.requestPasswordReset(email: "me@example.com")
        let error = await failure { try await studio.confirmPasswordReset(token: "t", newPassword: "0123456789") }
        #expect(error?.code == .invalidToken)
        try await studio.confirmEmail(token: "t")
        try await studio.resendVerificationEmail()
        let paths = transport.requests.map { $0.request.path ?? "" }
        #expect(paths == [
            "/api/v1/auth/password-reset", "/api/v1/auth/password-reset/confirm",
            "/api/v1/accounts/email-verification", "/api/v1/accounts/me/verification-email",
        ])
        let confirm = try #require(try JSONSerialization.jsonObject(with: transport.requests[1].body ?? Data()) as? [String: Any])
        #expect(confirm["new_password"] as? String == "0123456789")
    }
}
