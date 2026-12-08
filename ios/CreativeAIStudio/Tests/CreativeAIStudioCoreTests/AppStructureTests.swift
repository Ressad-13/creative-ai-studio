import CreativeAIStudioAPI
import CreativeAIStudioClient
import CreativeAIStudioCore
import Foundation
import Testing

private let projectID = "6f1c2b9e-3a4d-4c5e-8f70-1a2b3c4d5e6f"

@Suite struct DeepLinkTests {
    @Test func parsesTheLinksOfTheApp() {
        func link(_ string: String) -> DeepLink? { DeepLink(url: URL(string: string)!) }
        #expect(link("creativeaistudio://projects/\(projectID)") == .project(id: projectID))
        #expect(link("creativeaistudio://projects/\(projectID.uppercased())/studio/video") == .studio(projectID: projectID, kind: .video))
        #expect(link("https://studio.example.com/projects/\(projectID)/studio/photo") == .studio(projectID: projectID, kind: .photo))
        #expect(link("creativeaistudio://studios/generation") == .generations)
        #expect(link("creativeaistudio://media") == .tab(.media))
        #expect(link("creativeaistudio://account") == .tab(.account))
        #expect(link("https://studio.example.com/account/verify-email?token=abc%2B1") == .verifyEmail(token: "abc+1"))
        #expect(link("https://studio.example.com/account/reset-password?token=xyz") == .resetPassword(token: "xyz"))
        // Refused: other schemes, bad ids, unknown studios, missing tokens, extra segments.
        #expect(link("http://studio.example.com/projects/\(projectID)") == nil)
        #expect(link("creativeaistudio://projects/not-a-uuid") == nil)
        #expect(link("creativeaistudio://projects/\(projectID)/studio/music") == nil)
        #expect(link("https://studio.example.com/account/reset-password") == nil)
        #expect(link("https://studio.example.com/account/reset-password?token=" + String(repeating: "a", count: 257)) == nil)
        #expect(link("creativeaistudio://projects/\(projectID)/edit") == nil)
    }

    @Test func linksRoundTrip() {
        for link in [DeepLink.project(id: projectID), .studio(projectID: projectID, kind: .audio), .generations, .tab(.studios)] {
            #expect(DeepLink(url: link.url!) == link)
        }
        #expect(DeepLink.resetPassword(token: "t").url == nil)  // tokens are never put in app links
    }

    @Test func studiosFollowTheProjectKind() {
        #expect(StudioKind.available(for: .photo) == [.photo])
        #expect(StudioKind.available(for: .mixed) == [.video, .audio])
        #expect(StudioKind.available(for: .audio) == [.audio])
    }
}

@Suite @MainActor struct NavigationModelTests {
    @Test func deepLinksSelectTheTabAndBuildTheStack() {
        let navigation = NavigationModel()
        #expect(navigation.open(URL(string: "creativeaistudio://projects/\(projectID)/studio/photo")!))
        #expect(navigation.selectedTab == .projects)
        #expect(navigation.projectsPath == [.project(id: projectID), .studio(projectID: projectID, kind: .photo)])
        navigation.open(.generations)
        #expect(navigation.selectedTab == .studios && navigation.studiosPath == [.generations])
        #expect(navigation.projectsPath.count == 2)  // the other section keeps its stack
        navigation.open(.resetPassword(token: "t"))
        #expect(navigation.selectedTab == .account && navigation.accountAction == .resetPassword(token: "t"))
        #expect(!navigation.open(URL(string: "https://example.com/elsewhere")!))
        #expect(navigation.selectedTab == .account)
    }

    @Test func studiosOpenOnlyForTheirProjectKind() {
        let navigation = NavigationModel()
        let project = Project(id: projectID, name: "Clip", kind: .mixed, createdAt: Date(), updatedAt: Date(), version: 1, headSequence: 0, deletedAt: nil)
        #expect(!navigation.openStudio(.photo, for: project))
        #expect(navigation.projectsPath.isEmpty)
        #expect(navigation.openStudio(.audio, for: project))
        #expect(navigation.projectsPath.last == .studio(projectID: projectID, kind: .audio))
        navigation.forgetProject(projectID)
        #expect(navigation.projectsPath.isEmpty)
    }

    @Test func theSelectedTabAndStacksAreRestored() throws {
        let store = MemoryNavigationStore()
        let first = NavigationModel(store: store)
        first.open(.studio(projectID: projectID, kind: .video))
        first.open(.generations)
        first.open(.verifyEmail(token: "secret"))  // not persisted
        first.selectedTab = .studios

        let second = NavigationModel(store: store)
        #expect(second.selectedTab == .studios)
        #expect(second.projectsPath == [.project(id: projectID), .studio(projectID: projectID, kind: .video)])
        #expect(second.studiosPath == [.generations])
        #expect(second.accountAction == nil)
        #expect(String(decoding: store.data ?? Data(), as: UTF8.self).contains("secret") == false)

        second.popToRoot()
        #expect(NavigationModel(store: store).studiosPath.isEmpty)
        second.reset()
        #expect(NavigationModel(store: store).snapshot == NavigationSnapshot())
    }

    @Test func damagedOrIncoherentSnapshotsStartAtTheRoot() throws {
        let store = MemoryNavigationStore()
        store.data = Data("not json".utf8)
        #expect(NavigationModel(store: store).snapshot == NavigationSnapshot())

        var snapshot = NavigationSnapshot(selectedTab: .media, projectsPath: [.studio(projectID: projectID, kind: .photo)])
        store.data = try JSONEncoder().encode(snapshot)
        let model = NavigationModel(store: store)
        #expect(model.selectedTab == .media && model.projectsPath.isEmpty)  // a studio without its project

        snapshot.version = 99
        store.data = try JSONEncoder().encode(snapshot)
        #expect(NavigationModel(store: store).selectedTab == .projects)
    }
}

@Suite @MainActor struct PhotoSourceLoaderTests {
    func image(_ width: Int, _ height: Int) -> Data { Data("FAKEIMG \(width)x\(height)".utf8) }

    @Test func downloadsCachesAndDecodesTheOriginal() async {
        let downloads = FakeDownloads()
        let cache = MemoryCache()
        let id = await downloads.add(image(4032, 3024), contentType: "image/heic")
        let loader = PhotoSourceLoader(service: downloads, decoder: FakePhotoDecoder(), cache: cache)
        await loader.load(sourceMediaID: id)
        #expect(loader.image == .init(width: 4032, height: 3024))
        #expect(await downloads.downloads == 1)

        // Another studio session: from the cache, no download.
        let again = PhotoSourceLoader(service: downloads, decoder: FakePhotoDecoder(), cache: cache)
        await again.load(sourceMediaID: id)
        #expect(again.image == .init(width: 4032, height: 3024))
        #expect(await downloads.downloads == 1)

        // A damaged cache entry is downloaded again.
        await cache.damageAll()
        let third = PhotoSourceLoader(service: downloads, decoder: FakePhotoDecoder(), cache: cache)
        await third.load(sourceMediaID: id)
        #expect(third.image != nil)
        #expect(await downloads.downloads == 2)
    }

    @Test func unsupportedFormatsKeepTheOriginalWithAClearMessage() async {
        let downloads = FakeDownloads()
        let tiff = await downloads.add(image(10, 10), contentType: "image/tiff")
        let loader = PhotoSourceLoader(service: downloads, decoder: FakePhotoDecoder(), cache: nil)
        await loader.load(sourceMediaID: tiff)
        #expect(loader.message?.key == "photo.unsupported_format")
        #expect(loader.message?.text.contains("original is kept") == true)
        #expect(await downloads.downloads == 0)  // refused before downloading

        let broken = await downloads.add(Data("not an image".utf8), contentType: "image/png")
        await loader.load(sourceMediaID: broken)
        #expect(loader.message?.key == "photo.unsupported_format")
        #expect(await downloads.files[broken] == Data("not an image".utf8))
    }

    @Test func otherFailures() async {
        let downloads = FakeDownloads()
        let loader = PhotoSourceLoader(service: downloads, decoder: FakePhotoDecoder(), cache: nil)
        await loader.load(sourceMediaID: nil)
        #expect(loader.message?.key == "photo.no_source")

        let processing = await downloads.add(image(1, 1), contentType: "image/png", status: .processing)
        await loader.load(sourceMediaID: processing)
        #expect(loader.message?.key == "photo.source_not_ready")

        let big = await downloads.add(image(9000, 9000), contentType: "image/png")
        let small = PhotoSourceLoader(service: downloads, decoder: FakePhotoDecoder(), cache: nil, maxBytes: 4)
        await small.load(sourceMediaID: big)
        #expect(small.message?.key == "photo.source_too_large")

        await downloads.setCorruptNextDownload()
        await loader.load(sourceMediaID: big)
        #expect(loader.message?.key == "photo.download_corrupted")
        await loader.load(sourceMediaID: big)
        #expect(loader.image == .init(width: 9000, height: 9000))

        await loader.load(sourceMediaID: UUID().uuidString)
        #expect(loader.message?.key == "error.not_found")
    }
}

@Suite struct MediaPreviewTests {
    func media(_ status: MediaPreview.StatusPayload, _ reason: MediaPreview.ReasonPayload?) -> Media {
        Media(
            id: UUID().uuidString, projectId: nil, filename: "f", contentType: "image/heic", sizeBytes: 1, checksumSha256: "",
            status: .ready, receivedBytes: 1, width: nil, height: nil, durationMs: nil, thumbnailAvailable: status == .available,
            createdAt: Date(), updatedAt: Date(), version: 1, preview: .init(status: status, reason: reason)
        )
    }

    @Test func previewStatusesHaveUserMessages() throws {
        #expect(media(.available, nil).previewStatus == .thumbnail)
        #expect(media(.pending, nil).previewStatus == .pending)
        for reason in [MediaPreview.ReasonPayload.heic, .raw, .video, .audio] {
            guard case .decodedOnDevice(let message) = media(.unavailable, reason).previewStatus else {
                Issue.record("\(reason) is decoded on the device")
                continue
            }
            #expect(message.key == "media.preview.\(reason.rawValue)")
            #expect(message.text.contains("original is kept"))
        }
        #expect(media(.unavailable, .unsupportedFormat).previewStatus.message?.key == "media.preview.unsupported_format")
        #expect(media(.unavailable, .notGenerated).previewStatus.message?.key == "media.preview.not_generated")
        guard case .failed = media(.failed, .processingFailed).previewStatus else { Issue.record("failed"); return }

        // The real backend's media list sample.
        let list = try StudioSamples.decode(Components.Schemas.MediaList.self, "media_list")
        #expect(list.items.allSatisfy { $0.previewStatus.message == nil || $0.previewStatus != .thumbnail })
    }
}

@Suite @MainActor struct GenerationModelTests {
    @Test func withoutAnEngineNothingIsGenerated() async {
        let backend = FakeGenerations()
        let model = GenerationModel(service: backend)
        await model.load()
        #expect(model.availability == .notAvailable)
        #expect(!model.canGenerate(.image))
        #expect(await model.submit(GenerationDraft(kind: .image, prompt: "A lighthouse")) == nil)
        #expect(model.message == GenerationModel.notAvailableMessage)
        #expect(await backend.createCalls.isEmpty)
        #expect(model.generations.isEmpty)
    }

    @Test func theEngineDisappearingIsReported() async {
        let backend = FakeGenerations()
        await backend.configureEngine([.image])
        let model = GenerationModel(service: backend)
        await model.load()
        #expect(model.availability == .available(kinds: [.image], engines: ["local"]))
        await backend.configureEngine([])
        #expect(await model.submit(GenerationDraft(kind: .image, prompt: "A lighthouse")) == nil)
        #expect(model.availability == .notAvailable)
        #expect(model.message?.key == "generation.not_available")
        #expect(model.failedDraft == nil)
    }

    @Test func createRetryAndCancel() async throws {
        let backend = FakeGenerations()
        await backend.configureEngine([.image])
        let model = GenerationModel(service: backend)
        await model.load()
        #expect(await model.submit(GenerationDraft(kind: .video, prompt: "x")) == nil)
        #expect(model.message?.key == "generation.kind_not_available")
        #expect(await model.submit(GenerationDraft(kind: .image, prompt: "   ")) == nil)
        #expect(model.message?.key == "generation.invalid")

        await backend.setLoseNextAnswer()
        #expect(await model.submit(GenerationDraft(kind: .image, prompt: "  A lighthouse  ")) == nil)
        #expect(model.failedDraft != nil)
        let generation = try #require(await model.retrySubmission())
        let keys = await backend.createCalls
        #expect(keys.count == 2 && keys[0] == keys[1])  // same idempotency key
        #expect(await backend.items.count == 1)
        #expect(generation.prompt == "A lighthouse")
        #expect(model.needsPolling)

        await model.cancel(generation)
        #expect(model.generations.first?.status == .cancelled)
        #expect(!model.needsPolling)
        await model.cancel(model.generations[0])  // already final: nothing sent
        #expect(model.message == nil || model.message?.key != "error.generation_not_cancellable")
    }

    @Test func draftsFollowTheBackendLimits() {
        var draft = GenerationDraft(kind: .image, prompt: "ok")
        #expect(draft.isValid)
        draft.image = .init(width: 1001, height: 2056)
        #expect(draft.problems == [.invalidParameter("width"), .invalidParameter("height")])
        draft.image = .init(width: 1024, height: 768, steps: 0, guidanceScale: 31)
        #expect(draft.problems == [.invalidParameter("steps"), .invalidParameter("guidance_scale")])
        let id = UUID().uuidString
        draft = GenerationDraft(kind: .video, prompt: String(repeating: "a", count: 2001), inputMediaIDs: [id, id.lowercased()])
        draft.video = .init(durationMs: 31_000, fps: 0)
        #expect(Set(draft.problems) == [.promptTooLong, .duplicateInputs, .invalidParameter("duration_ms"), .invalidParameter("fps")])
        guard case .video(let body) = GenerationDraft(kind: .video, prompt: " p ").request else { Issue.record("video"); return }
        #expect(body.prompt == "p" && body.inputMediaIds == nil)
    }
}

@Suite @MainActor struct AccountFlowTests {
    @Test func passwordResetRequestAndConfirmation() async {
        let backend = FakeRecovery()
        let model = AccountRecoveryModel(service: backend)
        await model.requestPasswordReset(email: "nope")
        #expect(model.message?.key == "account.email_invalid")
        await model.requestPasswordReset(email: " me@example.com ")
        #expect(model.outcome == .resetEmailSent)
        #expect(await backend.resetRequests == ["me@example.com"])

        await model.confirmPasswordReset(PasswordResetForm(token: "reset-token", newPassword: "0123456789", confirmation: "012345678"))
        #expect(model.message?.key == "account.password_mismatch")
        await model.confirmPasswordReset(PasswordResetForm(token: "reset-token", newPassword: "short", confirmation: "short"))
        #expect(model.message?.key == "account.password_length")
        await model.confirmPasswordReset(PasswordResetForm(token: "expired", newPassword: "0123456789", confirmation: "0123456789"))
        #expect(model.message?.key == "error.invalid_token")
        await model.confirmPasswordReset(PasswordResetForm(token: "reset-token", newPassword: "0123456789", confirmation: "0123456789"))
        #expect(model.outcome == .passwordChanged)
        #expect(model.outcomeMessage?.key == "account.password_changed")
        #expect(await backend.newPassword == "0123456789")
    }

    @Test func emailVerification() async {
        let backend = FakeRecovery()
        let model = AccountRecoveryModel(service: backend)
        await model.resendVerificationEmail()
        #expect(model.outcome == .verificationEmailSent)
        await model.confirmEmail(token: "wrong")
        #expect(model.message?.key == "error.invalid_token")
        #expect(model.outcome == nil)
        await model.confirmEmail(token: "verify-token")
        #expect(model.outcome == .emailVerified)
        #expect(await backend.verified)
    }

    @Test func sessionSignInRefreshAndSignOutFlowsExist() async {
        // Sign-in/up/out/restore are covered by SessionModelTests; the token refresh by the
        // API package (AuthenticationMiddlewareTests). Here: reloading the account.
        let tokens = InMemoryTokenStore()
        let session = SessionModel(accounts: FakeAccounts(tokens: tokens), tokens: tokens)
        await session.reloadAccount()
        #expect(session.state == .unknown)  // not signed in: nothing to reload
        await session.signIn(SignInForm(email: "me@example.com", password: "correct horse battery"))
        await session.reloadAccount()
        #expect(session.account?.email == "me@example.com")
        await tokens.clear()
        await session.reloadAccount()
        #expect(session.state == .signedOut)
    }
}
