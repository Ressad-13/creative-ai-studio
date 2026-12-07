import CreativeAIStudioAPI
import CreativeAIStudioClient
import CreativeAIStudioCore
import Foundation

func makeProject(id: String = UUID().uuidString, name: String = "Trip", version: Int = 1) -> Project {
    Project(
        id: id, name: name, kind: .photo, createdAt: Date(), updatedAt: Date(), version: version,
        headSequence: 0, deletedAt: nil
    )
}

func makeAccount() -> Account {
    Account(id: UUID().uuidString, email: "me@example.com", displayName: "Me", emailVerified: true, createdAt: Date(), version: 1)
}

/// In-memory projects backend with the server's version rules.
actor FakeProjects: ProjectsService {
    var stored: [Project]
    var pageCalls: [String?] = []

    init(_ projects: [Project]) { stored = projects }

    func bumpVersion(of id: String, name: String) {
        guard let index = stored.firstIndex(where: { $0.id == id }) else { return }
        stored[index].version += 1
        stored[index].name = name
    }

    func listProjects(limit: Int, cursor: String?) -> Page<Project> {
        pageCalls.append(cursor)
        let start = cursor.flatMap(Int.init) ?? 0
        let end = min(start + limit, stored.count)
        return Page(items: Array(stored[start..<end]), nextCursor: end < stored.count ? String(end) : nil)
    }

    func project(id: String) throws -> Project {
        guard let project = stored.first(where: { $0.id == id }) else {
            throw APIError(status: 404, code: .notFound, message: "Not found.")
        }
        return project
    }

    func createProject(name: String, kind: ProjectKind) -> Project {
        let project = Project(
            id: UUID().uuidString, name: name, kind: kind, createdAt: Date(), updatedAt: Date(), version: 1,
            headSequence: 0, deletedAt: nil
        )
        stored.insert(project, at: 0)
        return project
    }

    func renameProject(id: String, name: String, version: Int) throws -> Project {
        guard let index = stored.firstIndex(where: { $0.id == id }) else {
            throw APIError(status: 404, code: .notFound, message: "Not found.")
        }
        guard stored[index].version == version else {
            throw APIError(status: 409, code: .versionConflict, message: "Changed.", currentVersion: stored[index].version)
        }
        stored[index].name = name
        stored[index].version += 1
        return stored[index]
    }

    func trashProject(id: String, version: Int) throws {
        guard let index = stored.firstIndex(where: { $0.id == id }) else {
            throw APIError(status: 404, code: .notFound, message: "Not found.")
        }
        guard stored[index].version == version else {
            throw APIError(status: 409, code: .versionConflict, message: "Changed.")
        }
        stored.remove(at: index)
    }
}

/// Accounts backend: one known user.
actor FakeAccounts: AccountsService {
    let tokens: InMemoryTokenStore
    var reachable = true

    init(tokens: InMemoryTokenStore) { self.tokens = tokens }

    func setReachable(_ value: Bool) { reachable = value }

    func signUp(email: String, password: String, displayName: String) async throws -> Account {
        if email == "taken@example.com" { throw APIError(status: 409, code: .emailTaken, message: "Taken.") }
        return try await signIn(email: email, password: password)
    }

    func signIn(email: String, password: String) async throws -> Account {
        guard password == "correct horse battery" else {
            throw APIError(status: 401, code: .invalidCredentials, message: "Invalid email or password.")
        }
        await tokens.save(TokenPair(
            accessToken: "a", refreshToken: "r", accessExpiresAt: Date(), refreshExpiresAt: Date()
        ))
        return makeAccount()
    }

    func signOut() async throws {
        await tokens.clear()
        guard reachable else { throw URLError(.notConnectedToInternet) }
    }

    func currentAccount() async throws -> Account {
        guard reachable else { throw URLError(.notConnectedToInternet) }
        guard await tokens.load() != nil else { throw APIError(status: 401, code: .unauthorized, message: "") }
        return makeAccount()
    }
}

/// Media backend keeping uploads in memory, with the server's offset rule.
actor FakeMedia: MediaService {
    var media: [String: Media] = [:]
    var content: [String: Data] = [:]
    var declaredChecksum: [String: String] = [:]
    var chunkCalls = 0
    var failChunkAfter: Int?

    func setFailChunk(after count: Int?) { failChunkAfter = count }

    func listMedia(projectID: String?, limit: Int, cursor: String?) -> Page<Media> {
        Page(items: media.values.sorted { $0.createdAt > $1.createdAt }, nextCursor: nil)
    }

    func createMedia(filename: String, contentType: String, sizeBytes: Int, checksumSHA256: String, projectID: String?) -> MediaUpload {
        let id = UUID().uuidString
        let record = Media(
            id: id, projectId: projectID, filename: filename, contentType: contentType, sizeBytes: sizeBytes,
            checksumSha256: checksumSHA256, status: .pendingUpload, receivedBytes: 0, width: nil, height: nil,
            durationMs: nil, thumbnailAvailable: false, createdAt: Date(), updatedAt: Date(), version: 1,
            preview: .init(status: .pending, reason: nil)
        )
        media[id] = record
        content[id] = Data()
        declaredChecksum[id] = checksumSHA256
        return MediaUpload(media: record, target: target(id))
    }

    nonisolated func target(_ id: String) -> UploadTarget {
        UploadTarget(url: "http://h/api/v1/media/\(id)/content?expires=1&signature=s", method: .put, expiresAt: Date(), chunkSize: 4)
    }

    func uploadState(mediaID: String) throws -> UploadState {
        guard let record = media[mediaID] else { throw APIError(status: 404, code: .notFound, message: "") }
        let received = content[mediaID]?.count ?? 0
        return UploadState(
            receivedBytes: received, sizeBytes: record.sizeBytes,
            target: record.status == .pendingUpload ? target(mediaID) : nil
        )
    }

    func uploadChunk(_ data: Data, range: ChunkRange, totalBytes: Int, to target: UploadTarget) throws -> Int {
        chunkCalls += 1
        if let limit = failChunkAfter, chunkCalls > limit { throw URLError(.networkConnectionLost) }
        let id = SignedUploadURL(target.url)!.mediaID
        let current = content[id] ?? Data()
        guard range.start == current.count else {
            throw APIError(status: 409, code: .offsetMismatch, message: "", receivedBytes: current.count)
        }
        content[id] = current + data
        return content[id]!.count
    }

    func completeUpload(mediaID: String) throws -> (media: Media, jobID: String) {
        guard var record = media[mediaID], let data = content[mediaID], data.count == record.sizeBytes else {
            throw APIError(status: 409, code: .uploadIncomplete, message: "")
        }
        guard SHA256Hasher.hex(of: data) == declaredChecksum[mediaID] else {
            throw APIError(status: 422, code: .checksumMismatch, message: "")
        }
        record.status = .processing
        record.receivedBytes = data.count
        media[mediaID] = record
        return (record, UUID().uuidString)
    }

    func job(id: String) throws -> Job { throw CancellationError() }
}

final class MemorySettingsStore: SettingsStore, @unchecked Sendable {
    var value: AppSettings?
    func load() -> AppSettings? { value }
    func save(_ settings: AppSettings) { value = settings }
}
