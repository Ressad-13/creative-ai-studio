import CreativeAIStudioAPI
import CreativeAIStudioClient
import CreativeAIStudioCore
import Foundation
import Testing

@MainActor @Suite struct SessionModelTests {
    @Test func signInSucceedsAndStoresTokens() async {
        let tokens = InMemoryTokenStore()
        let session = SessionModel(accounts: FakeAccounts(tokens: tokens), tokens: tokens)
        await session.signIn(SignInForm(email: " me@example.com ", password: "correct horse battery"))
        #expect(session.account?.email == "me@example.com")
        #expect(await tokens.load() != nil)
        #expect(session.message == nil)
    }

    @Test func wrongPasswordShowsAMessage() async {
        let tokens = InMemoryTokenStore()
        let session = SessionModel(accounts: FakeAccounts(tokens: tokens), tokens: tokens)
        await session.signIn(SignInForm(email: "me@example.com", password: "nope"))
        #expect(session.state == .unknown)
        #expect(session.message?.key == "error.invalid_credentials")
    }

    @Test func signUpWithATakenEmail() async {
        let tokens = InMemoryTokenStore()
        let session = SessionModel(accounts: FakeAccounts(tokens: tokens), tokens: tokens)
        await session.signUp(SignUpForm(email: "taken@example.com", password: "correct horse battery"))
        #expect(session.message?.key == "error.email_taken")
    }

    @Test func restoreWithAndWithoutTokens() async {
        let empty = InMemoryTokenStore()
        let signedOut = SessionModel(accounts: FakeAccounts(tokens: empty), tokens: empty)
        await signedOut.restore()
        #expect(signedOut.state == .signedOut)

        let stored = InMemoryTokenStore(TokenPair(accessToken: "a", refreshToken: "r", accessExpiresAt: Date(), refreshExpiresAt: Date()))
        let signedIn = SessionModel(accounts: FakeAccounts(tokens: stored), tokens: stored)
        await signedIn.restore()
        #expect(signedIn.account != nil)
    }

    @Test func offlineRestoreKeepsTheTokens() async {
        let stored = InMemoryTokenStore(TokenPair(accessToken: "a", refreshToken: "r", accessExpiresAt: Date(), refreshExpiresAt: Date()))
        let accounts = FakeAccounts(tokens: stored)
        await accounts.setReachable(false)
        let session = SessionModel(accounts: accounts, tokens: stored)
        await session.restore()
        #expect(session.state == .signedOut)
        #expect(session.message?.key == "error.offline")
        #expect(await stored.load() != nil)
    }

    @Test func signOutWorksOffline() async {
        let tokens = InMemoryTokenStore()
        let accounts = FakeAccounts(tokens: tokens)
        let session = SessionModel(accounts: accounts, tokens: tokens)
        await session.signIn(SignInForm(email: "me@example.com", password: "correct horse battery"))
        await accounts.setReachable(false)
        await session.signOut()
        #expect(session.state == .signedOut)
        #expect(await tokens.load() == nil)
    }

    @Test func formsMirrorTheServerLimits() {
        #expect(!SignInForm(email: "nobody", password: "x").isValid)
        #expect(SignInForm(email: "a@b.co", password: "x").isValid)
        #expect(SignUpForm(email: "a@b.co", password: "short").problems == [.passwordTooShort])
        #expect(SignUpForm(email: "a@b", password: "0123456789").problems == [.email])
        #expect(SignUpForm(email: "a@b.co", password: "0123456789", displayName: String(repeating: "x", count: 101)).problems == [.displayNameTooLong])
    }
}

@MainActor @Suite struct ProjectsModelTests {
    @Test func paginatesWithoutDuplicates() async {
        let projects = (0..<5).map { makeProject(name: "P\($0)") }
        let service = FakeProjects(projects)
        let model = ProjectsListModel(service: service, pageSize: 2)
        await model.refresh()
        #expect(model.projects.count == 2)
        #expect(model.canLoadMore)
        await model.loadMore()
        await model.loadMore()
        #expect(model.projects.map(\.name) == ["P0", "P1", "P2", "P3", "P4"])
        #expect(!model.canLoadMore)
        #expect(await service.pageCalls == [nil, "2", "4"])
    }

    @Test func createValidatesAndInserts() async {
        let model = ProjectsListModel(service: FakeProjects([]))
        #expect(await model.create(name: "   ", kind: .photo) == nil)
        #expect(model.message?.key == "projects.name_invalid")
        let created = await model.create(name: "  Lisbon ", kind: .video)
        #expect(created?.name == "Lisbon")
        #expect(model.projects.first?.kind == .video)
    }

    @Test func renameConflictReloadsTheProject() async {
        let project = makeProject(name: "Trip")
        let service = FakeProjects([project])
        let detail = ProjectDetailModel(project: project, service: service)
        await service.bumpVersion(of: project.id, name: "Changed on the web")
        #expect(await detail.rename(to: "Mine") == false)
        #expect(detail.message?.key == "error.conflict")
        #expect(detail.project.name == "Changed on the web")
        #expect(detail.project.version == 2)
        #expect(await detail.rename(to: "Mine") == true)
        #expect(detail.project.version == 3)
    }

    @Test func trashUsesTheVersion() async {
        let project = makeProject()
        let service = FakeProjects([project])
        let model = ProjectsListModel(service: service)
        await model.refresh()
        await model.trash(project)
        #expect(model.projects.isEmpty)
    }
}

@MainActor @Suite struct SettingsModelTests {
    @Test func serverAddressRules() {
        #expect(AppSettings(serverURL: "https://studio.example.org").validatedServerURL != nil)
        #expect(AppSettings(serverURL: "http://192.168.1.20:8000").validatedServerURL != nil)
        #expect(AppSettings(serverURL: "http://studio.example.org").validatedServerURL == nil)
        #expect(AppSettings(serverURL: "ftp://x.org").validatedServerURL == nil)
        #expect(AppSettings(serverURL: "https://x.org/?a=1").validatedServerURL == nil)
        #expect(AppSettings(serverURL: "").validatedServerURL == nil)
    }

    @Test func saveClampsAndPersists() {
        let store = MemorySettingsStore()
        let model = SettingsModel(store: store)
        #expect(!model.save())
        #expect(model.message?.key == "settings.server_invalid")
        model.settings = AppSettings(serverURL: "https://x.org", deviceName: String(repeating: "d", count: 150), refreshIntervalSeconds: 1)
        #expect(model.save())
        #expect(store.value?.deviceName.count == 100)
        #expect(store.value?.refreshIntervalSeconds == 15)
        #expect(SettingsModel(store: store).settings.serverURL == "https://x.org")
    }
}

@MainActor @Suite struct MediaLibraryModelTests {
    let directory: URL

    init() throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent("media-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    func file(_ text: String) throws -> FileMediaSource {
        let url = directory.appendingPathComponent("\(UUID().uuidString).jpg")
        try Data(text.utf8).write(to: url)
        return try FileMediaSource(url: url, contentType: "image/jpeg")
    }

    @Test func uploadsInChunksAndConfirms() async throws {
        let service = FakeMedia()
        let queue = UploadQueue(file: directory.appendingPathComponent("uploads.json"))
        let model = MediaLibraryModel(service: service, queue: queue, uploadDirectory: directory)
        let source = try file("0123456789")
        await model.upload(source)
        #expect(model.uploads.isEmpty)
        #expect(model.items.first?.status == .processing)
        #expect(await service.chunkCalls == 3)  // chunk_size 4: 4 + 4 + 2
        #expect(await queue.pending.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: source.url.path))  // local copy removed
        #expect(model.needsPolling)
    }

    @Test func anInterruptedUploadResumesFromTheServerOffset() async throws {
        let service = FakeMedia()
        let queueFile = directory.appendingPathComponent("uploads.json")
        let model = MediaLibraryModel(service: service, queue: UploadQueue(file: queueFile), uploadDirectory: directory)
        await service.setFailChunk(after: 1)
        await model.upload(try file("0123456789"))
        guard case .failed(let message)? = model.uploads.values.first else {
            Issue.record("the upload should have failed")
            return
        }
        #expect(message.key == "error.offline")

        // Next launch: a new queue reads the persisted record.
        await service.setFailChunk(after: nil)
        let relaunched = MediaLibraryModel(service: service, queue: UploadQueue(file: queueFile), uploadDirectory: directory)
        #expect(await UploadQueue(file: queueFile).pending.count == 1)
        await relaunched.resumePendingUploads()
        #expect(relaunched.uploads.isEmpty)
        #expect(await service.chunkCalls == 4)  // 1 sent + 1 failed, then 2 more from offset 4
        let stored = await service.media.values.first
        #expect(stored?.status == .processing)
        #expect(await UploadQueue(file: queueFile).pending.isEmpty)
    }

    @Test func checksumIsComputedFromTheFile() async throws {
        let source = try file("abc")
        #expect(try await source.sha256() == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        #expect(try await source.read(ChunkRange(start: 1, end: 2)) == Data("bc".utf8))
    }
}

@Suite struct UserMessageTests {
    @Test func messagesForCommonCodes() {
        #expect(UserMessage.from(APIError(status: 429, code: .tooManyRequests, message: "")).key == "error.rate_limited")
        #expect(UserMessage.from(APIError(status: 401, code: .invalidRefreshToken, message: "")).key == "error.session_expired")
        let validation = APIError(
            status: 422, code: .validationError, message: "Request validation failed.",
            details: [.init(location: ["body", "password"], message: "too short")]
        )
        #expect(UserMessage.from(validation).text == "password: too short")
        #expect(UserMessage.from(APIError(status: 409, code: "brand_new", message: "Server text.")).text == "Server text.")
        #expect(UserMessage.from(CancellationError()).key == "error.unexpected")
    }
}
