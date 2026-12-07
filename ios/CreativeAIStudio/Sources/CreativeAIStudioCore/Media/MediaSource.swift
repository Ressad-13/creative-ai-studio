import CreativeAIStudioClient
import Foundation

/// A file to upload. On iOS it is a copy of the picked photo or video in the app's
/// container (PhotosPicker gives a transferable file that must be copied first).
public protocol MediaSource: Sendable {
    var filename: String { get }
    var contentType: String { get }
    var sizeBytes: Int { get }
    func read(_ range: ChunkRange) async throws -> Data
}

/// A file on disk, read chunk by chunk (never fully loaded in memory).
public struct FileMediaSource: MediaSource {
    public let url: URL
    public let filename: String
    public let contentType: String
    public let sizeBytes: Int

    public init(url: URL, contentType: String) throws {
        self.url = url
        self.filename = url.lastPathComponent
        self.contentType = contentType
        let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
        self.sizeBytes = (attributes[.size] as? NSNumber)?.intValue ?? 0
    }

    public func read(_ range: ChunkRange) async throws -> Data {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        try handle.seek(toOffset: UInt64(range.start))
        return try handle.read(upToCount: range.length) ?? Data()
    }
}

extension MediaSource {
    /// SHA-256 of the whole file, read in 1 MiB pieces.
    public func sha256() async throws -> String {
        var hasher = SHA256Hasher()
        let plan = UploadPlan(totalBytes: sizeBytes, chunkSize: 1 << 20)
        for chunk in plan.chunks() { hasher.update(try await read(chunk)) }
        return hasher.finalizeHex()
    }
}
