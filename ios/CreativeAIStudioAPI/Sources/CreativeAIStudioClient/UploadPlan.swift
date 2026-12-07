import Foundation

/// An inclusive byte range of a chunk, sent as `Content-Range: bytes <start>-<end>/<total>`.
public struct ChunkRange: Sendable, Equatable {
    public var start: Int
    public var end: Int

    public init(start: Int, end: Int) {
        precondition(start >= 0 && end >= start, "invalid chunk range")
        self.start = start
        self.end = end
    }

    public var length: Int { end - start + 1 }

    public func contentRange(total: Int) -> String { "bytes \(start)-\(end)/\(total)" }
}

/// Splits a file into the chunks of a resumable upload (PUT /api/v1/media/{id}/content).
///
/// The server accepts a chunk only if it starts at its received_bytes (409
/// offset_mismatch otherwise, with the right received_bytes), so an upload resumes from
/// the server's offset after an interruption, never from a local guess.
public struct UploadPlan: Sendable, Equatable {
    public var totalBytes: Int
    public var chunkSize: Int

    public init(totalBytes: Int, chunkSize: Int) {
        precondition(totalBytes > 0, "an upload has at least one byte")
        precondition(chunkSize > 0, "chunk size must be positive")
        self.totalBytes = totalBytes
        self.chunkSize = chunkSize
    }

    /// The chunks still to send when the server already holds `receivedBytes`.
    public func chunks(from receivedBytes: Int = 0) -> [ChunkRange] {
        var result: [ChunkRange] = []
        var start = max(0, receivedBytes)
        while start < totalBytes {
            let end = min(start + chunkSize, totalBytes) - 1
            result.append(ChunkRange(start: start, end: end))
            start = end + 1
        }
        return result
    }

    /// Fraction of the file the server holds, from 0 to 1.
    public func progress(receivedBytes: Int) -> Double {
        min(1, Double(max(0, receivedBytes)) / Double(totalBytes))
    }
}

/// The parts of a signed upload URL the generated client needs
/// (…/api/v1/media/{media_id}/content?expires=…&signature=…).
public struct SignedUploadURL: Sendable, Equatable {
    public var mediaID: String
    public var expires: String
    public var signature: String

    public init?(_ string: String) {
        guard let components = URLComponents(string: string) else { return nil }
        let parts = components.path.split(separator: "/")
        guard parts.count >= 2, parts.last == "content" else { return nil }
        let items = components.queryItems ?? []
        guard let expires = items.first(where: { $0.name == "expires" })?.value,
            let signature = items.first(where: { $0.name == "signature" })?.value
        else { return nil }
        self.mediaID = String(parts[parts.count - 2])
        self.expires = expires
        self.signature = signature
    }
}

/// Runs a resumable upload with any MediaService (foreground, chunk by chunk).
///
/// On iOS, large files should rather use a background URLSession upload task per chunk
/// with the same plan (see ios/README.md): this runner is the portable version, used on
/// Linux tests and for small files in the foreground.
public struct ResumableUploader: Sendable {
    public typealias ReadChunk = @Sendable (ChunkRange) async throws -> Data
    public typealias Progress = @Sendable (Double) async -> Void

    private let service: any MediaService
    /// How many times an offset mismatch or an expired signature may be recovered.
    public var maxRecoveries: Int

    public init(service: any MediaService, maxRecoveries: Int = 5) {
        self.service = service
        self.maxRecoveries = maxRecoveries
    }

    /// Uploads every missing byte and returns the server's final received_bytes.
    public func upload(
        mediaID: String,
        totalBytes: Int,
        target initialTarget: UploadTarget,
        startingAt receivedBytes: Int = 0,
        read: ReadChunk,
        progress: Progress? = nil
    ) async throws -> Int {
        var target = initialTarget
        var offset = receivedBytes
        var recoveries = 0
        while offset < totalBytes {
            let plan = UploadPlan(totalBytes: totalBytes, chunkSize: max(1, target.chunkSize))
            guard let chunk = plan.chunks(from: offset).first else { break }
            do {
                offset = try await service.uploadChunk(
                    try await read(chunk), range: chunk, totalBytes: totalBytes, to: target
                )
                await progress?(plan.progress(receivedBytes: offset))
            } catch let error as APIError
                where error.code == .offsetMismatch || error.code == .invalidSignature
            {
                recoveries += 1
                guard recoveries <= maxRecoveries else { throw error }
                let state = try await service.uploadState(mediaID: mediaID)
                guard let fresh = state.target else { return state.receivedBytes }
                target = fresh
                offset = state.receivedBytes
            }
        }
        return offset
    }
}
