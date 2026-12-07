import CreativeAIStudioAPI
import CreativeAIStudioClient
import Foundation
import Testing

@Suite struct UploadPlanTests {
    @Test func chunksCoverTheFileExactly() {
        let plan = UploadPlan(totalBytes: 10, chunkSize: 4)
        #expect(plan.chunks() == [.init(start: 0, end: 3), .init(start: 4, end: 7), .init(start: 8, end: 9)])
        #expect(plan.chunks().map { $0.contentRange(total: 10) } == ["bytes 0-3/10", "bytes 4-7/10", "bytes 8-9/10"])
        #expect(plan.chunks(from: 6) == [.init(start: 6, end: 9)])
        #expect(plan.chunks(from: 10).isEmpty)
        #expect(plan.progress(receivedBytes: 5) == 0.5)
    }

    @Test func signedURLParsing() {
        let url = SignedUploadURL("http://h/api/v1/media/abc/content?expires=17&signature=ff")
        #expect(url == SignedUploadURL("http://h/api/v1/media/abc/content?signature=ff&expires=17"))
        #expect(url?.mediaID == "abc")
        #expect(SignedUploadURL("http://h/api/v1/media/abc/content?expires=17") == nil)
        #expect(SignedUploadURL("http://h/api/v1/media/abc/file?expires=1&signature=f") == nil)
    }
}

/// A media service that keeps the server's received bytes in memory, like the backend.
actor FakeMediaServer: MediaService {
    var received = Data()
    let total: Int
    var failNextWith: APIError?
    var stateCalls = 0
    var contentRanges: [String] = []

    init(total: Int) { self.total = total }

    func failNext(_ error: APIError) { failNextWith = error }

    nonisolated var target: UploadTarget {
        UploadTarget(
            url: "http://h/api/v1/media/m1/content?expires=1&signature=s", method: .put,
            expiresAt: Date(timeIntervalSince1970: 2_000_000_000), chunkSize: 3
        )
    }

    func uploadChunk(_ data: Data, range: ChunkRange, totalBytes: Int, to target: UploadTarget) throws -> Int {
        contentRanges.append(range.contentRange(total: totalBytes))
        if let error = failNextWith {
            failNextWith = nil
            throw error
        }
        guard range.start == received.count else {
            throw APIError(status: 409, code: .offsetMismatch, message: "", receivedBytes: received.count)
        }
        received.append(data)
        return received.count
    }

    func uploadState(mediaID: String) -> UploadState {
        stateCalls += 1
        return UploadState(receivedBytes: received.count, sizeBytes: total, target: received.count < total ? target : nil)
    }

    func listMedia(projectID: String?, limit: Int, cursor: String?) throws -> Page<Media> { throw CancellationError() }
    func createMedia(filename: String, contentType: String, sizeBytes: Int, checksumSHA256: String, projectID: String?) throws -> MediaUpload { throw CancellationError() }
    func completeUpload(mediaID: String) throws -> (media: Media, jobID: String) { throw CancellationError() }
    func job(id: String) throws -> Job { throw CancellationError() }
}

@Suite struct ResumableUploaderTests {
    let file = Data("0123456789".utf8)

    func read(_ file: Data) -> ResumableUploader.ReadChunk {
        { range in file.subdata(in: range.start..<(range.end + 1)) }
    }

    @Test func uploadsEveryChunkInOrder() async throws {
        let server = FakeMediaServer(total: file.count)
        let received = try await ResumableUploader(service: server)
            .upload(mediaID: "m1", totalBytes: file.count, target: server.target, read: read(file))
        #expect(received == 10)
        #expect(await server.received == file)
        #expect(await server.contentRanges == ["bytes 0-2/10", "bytes 3-5/10", "bytes 6-8/10", "bytes 9-9/10"])
    }

    @Test func resumesFromTheServerOffsetAfterAMismatch() async throws {
        let server = FakeMediaServer(total: file.count)
        _ = try await server.uploadChunk(file.prefix(6), range: .init(start: 0, end: 5), totalBytes: 10, to: server.target)
        // The app believes nothing was sent (e.g. it was killed): the server corrects it.
        let received = try await ResumableUploader(service: server)
            .upload(mediaID: "m1", totalBytes: file.count, target: server.target, read: read(file))
        #expect(received == 10)
        #expect(await server.received == file)
        #expect(await server.stateCalls == 1)
    }

    @Test func anExpiredSignatureFetchesAFreshTarget() async throws {
        let server = FakeMediaServer(total: file.count)
        await server.failNext(APIError(status: 403, code: .invalidSignature, message: ""))
        let received = try await ResumableUploader(service: server)
            .upload(mediaID: "m1", totalBytes: file.count, target: server.target, read: read(file))
        #expect(received == 10)
        #expect(await server.stateCalls == 1)
    }

    @Test func otherErrorsAndTooManyRecoveriesStop() async throws {
        let server = FakeMediaServer(total: file.count)
        await server.failNext(APIError(status: 422, code: .contentTypeMismatch, message: ""))
        await #expect(throws: APIError.self) {
            try await ResumableUploader(service: server)
                .upload(mediaID: "m1", totalBytes: 10, target: server.target, read: read(file))
        }
        let stubborn = FakeMediaServer(total: file.count)
        let wrongOffset: ResumableUploader.ReadChunk = { _ in Data("x".utf8) }
        _ = try await stubborn.uploadChunk(Data("abc".utf8), range: .init(start: 0, end: 2), totalBytes: 10, to: stubborn.target)
        await #expect(throws: APIError.self) {
            // Always claims offset 0 is the right start: recoveries run out.
            try await ResumableUploader(service: AlwaysMismatch(), maxRecoveries: 2)
                .upload(mediaID: "m1", totalBytes: 10, target: stubborn.target, read: wrongOffset)
        }
    }
}

/// A server that always answers offset_mismatch with offset 0.
struct AlwaysMismatch: MediaService {
    func uploadChunk(_ data: Data, range: ChunkRange, totalBytes: Int, to target: UploadTarget) throws -> Int {
        throw APIError(status: 409, code: .offsetMismatch, message: "", receivedBytes: 0)
    }
    func uploadState(mediaID: String) -> UploadState {
        UploadState(
            receivedBytes: 0, sizeBytes: 10,
            target: .init(url: "http://h/api/v1/media/m1/content?expires=1&signature=s", method: .put, expiresAt: Date(), chunkSize: 3)
        )
    }
    func listMedia(projectID: String?, limit: Int, cursor: String?) throws -> Page<Media> { throw CancellationError() }
    func createMedia(filename: String, contentType: String, sizeBytes: Int, checksumSHA256: String, projectID: String?) throws -> MediaUpload { throw CancellationError() }
    func completeUpload(mediaID: String) throws -> (media: Media, jobID: String) { throw CancellationError() }
    func job(id: String) throws -> Job { throw CancellationError() }
}
