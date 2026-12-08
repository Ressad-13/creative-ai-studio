import CreativeAIStudioClient
import Foundation
import Observation

/// Decodes an original image on the device. The Apple implementation
/// (CoreImagePhotoDecoder: ImageIO/CoreImage, HEIC included) is compiled on Apple
/// platforms only; tests use a fake.
public protocol PhotoDecoder: Sendable {
    associatedtype Image: Sendable
    /// Whether this device can decode the content type at all (checked before downloading).
    func canDecode(contentType: String) -> Bool
    /// Decodes the bytes; throws PhotoDecodingError.unsupportedFormat when it cannot.
    func decode(_ data: Data, contentType: String) throws -> Image
}

public enum PhotoDecodingError: Error, Equatable, Sendable {
    case unsupportedFormat
}

/// Downloaded originals, keyed by media id and checksum (a changed file never matches).
public protocol MediaFileCache: Sendable {
    func data(forKey key: String) async -> Data?
    func store(_ data: Data, forKey key: String) async throws
}

/// A cache in a directory (Caches/Originals on iOS: the system may purge it, and the
/// original stays on the server).
public actor DirectoryMediaCache: MediaFileCache {
    private let directory: URL

    public init(directory: URL) { self.directory = directory }

    public func data(forKey key: String) -> Data? { try? Data(contentsOf: url(key)) }

    public func store(_ data: Data, forKey key: String) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try data.write(to: url(key), options: .atomic)
    }

    private func url(_ key: String) -> URL {
        // Keys are "<uuid>-<hex sha256>": safe as file names.
        directory.appendingPathComponent(key.filter { $0.isLetter || $0.isNumber || $0 == "-" })
    }
}

/// Opens the original of a photo project's source media for the photo studio:
/// media record, signed download link, cache, integrity check (SHA-256 of the record),
/// decoding on the device. The original is never modified, whatever happens.
@Observable @MainActor
public final class PhotoSourceLoader<Decoder: PhotoDecoder> {
    public enum Phase: Sendable {
        case idle
        case loading
        case loaded(Decoder.Image, Media)
        case failed(UserMessage)
    }

    /// Largest original opened on the device (the server accepts up to 5 GiB).
    public static var defaultMaxBytes: Int { 200 * 1024 * 1024 }

    public private(set) var phase: Phase = .idle
    public private(set) var loadedMediaID: String?

    private let service: any MediaDownloadService
    private let decoder: Decoder
    private let cache: (any MediaFileCache)?
    private let maxBytes: Int

    public init(service: any MediaDownloadService, decoder: Decoder, cache: (any MediaFileCache)?, maxBytes: Int = 200 * 1024 * 1024) {
        self.service = service
        self.decoder = decoder
        self.cache = cache
        self.maxBytes = maxBytes
    }

    public var image: Decoder.Image? {
        if case .loaded(let image, _) = phase { return image }
        return nil
    }

    public var message: UserMessage? {
        if case .failed(let message) = phase { return message }
        return nil
    }

    /// Loads the source of a photo state (nil: the project has no photo yet).
    public func load(sourceMediaID: String?) async {
        guard let mediaID = sourceMediaID else {
            loadedMediaID = nil
            phase = .failed(Self.noSource)
            return
        }
        if loadedMediaID == mediaID, case .loaded = phase { return }
        phase = .loading
        do {
            let (image, media) = try await open(mediaID)
            loadedMediaID = mediaID
            phase = .loaded(image, media)
        } catch {
            loadedMediaID = nil
            phase = .failed(Self.message(for: error))
        }
    }

    private func open(_ mediaID: String) async throws -> (Decoder.Image, Media) {
        let media = try await service.media(id: mediaID)
        guard media.status == .ready else { throw LoaderError.notReady(media.status) }
        guard decoder.canDecode(contentType: media.contentType) else { throw PhotoDecodingError.unsupportedFormat }
        guard media.sizeBytes <= maxBytes else { throw LoaderError.tooLarge }
        let key = "\(media.id)-\(media.checksumSha256)"
        var data = await cache?.data(forKey: key)
        if let cached = data, SHA256Hasher.hex(of: cached) != media.checksumSha256 { data = nil }  // damaged
        if data == nil {
            let link = try await service.downloadLink(mediaID: media.id)
            let downloaded = try await service.download(link, maxBytes: maxBytes)
            guard SHA256Hasher.hex(of: downloaded) == media.checksumSha256 else { throw LoaderError.checksumMismatch }
            try? await cache?.store(downloaded, forKey: key)
            data = downloaded
        }
        return (try decoder.decode(data ?? Data(), contentType: media.contentType), media)
    }

    enum LoaderError: Error {
        case notReady(MediaStatus)
        case tooLarge
        case checksumMismatch
    }

    static var noSource: UserMessage {
        UserMessage(key: "photo.no_source", text: "This project has no photo yet. Choose one from the library.")
    }

    static func message(for error: any Error) -> UserMessage {
        switch error {
        case PhotoDecodingError.unsupportedFormat:
            return UserMessage(
                key: "photo.unsupported_format",
                text: "This image format cannot be opened on this device. The original is kept unchanged."
            )
        case LoaderError.notReady(let status) where status == .failed:
            return UserMessage(key: "photo.source_failed", text: "This photo could not be processed. The original is kept.")
        case LoaderError.notReady:
            return UserMessage(key: "photo.source_not_ready", text: "This photo is still being uploaded or processed. Try again in a moment.")
        case LoaderError.tooLarge:
            return UserMessage(key: "photo.source_too_large", text: "This photo is too large to edit on this device. The original is kept.")
        case LoaderError.checksumMismatch:
            return UserMessage(key: "photo.download_corrupted", text: "The photo did not download correctly. Try again.")
        default:
            return UserMessage.from(error)
        }
    }
}
