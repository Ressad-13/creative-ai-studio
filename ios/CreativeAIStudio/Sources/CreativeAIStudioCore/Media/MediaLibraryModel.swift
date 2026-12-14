import CreativeAIStudioClient
import Foundation
import Observation

/// Media library: list, resumable uploads, processing status.
@Observable @MainActor
public final class MediaLibraryModel {
    public enum UploadPhase: Equatable, Sendable {
        case hashing
        case uploading(progress: Double)
        case confirming
        case failed(UserMessage)
    }

    public private(set) var items: [Media] = []
    public private(set) var nextCursor: String?
    public private(set) var isLoading = false
    public private(set) var hasLoaded = false
    /// The error of the last list request (cleared by a successful one).
    public private(set) var loadError: UserMessage?
    /// Uploads in progress, by media id (or by file name while hashing).
    public private(set) var uploads: [String: UploadPhase] = [:]
    public var message: UserMessage?

    public let projectID: String?
    private let service: any MediaService
    private let queue: UploadQueue
    private let uploadDirectory: URL

    public init(service: any MediaService, queue: UploadQueue, uploadDirectory: URL, projectID: String? = nil) {
        self.service = service
        self.queue = queue
        self.uploadDirectory = uploadDirectory
        self.projectID = projectID
    }

    public func refresh() async {
        await load(cursor: nil)
    }

    public func loadMore() async {
        guard let cursor = nextCursor, !isLoading else { return }
        await load(cursor: cursor)
    }

    /// Loading, empty, error or content (see ContentPhase).
    public var phase: ContentPhase {
        .of(hasLoaded: hasLoaded, isLoading: isLoading, isEmpty: items.isEmpty && uploads.isEmpty, error: loadError)
    }

    /// True when another page exists and no request is running.
    public var canLoadMore: Bool { nextCursor != nil && !isLoading }

    /// The page size of the list requests (the backend allows 1 to 200).
    public static let pageSize = 50

    /// Items filtered by kind, on the pages loaded so far. (The backend also filters with
    /// `kind=`; MediaService.listMedia does not expose it yet, so the filter is local.)
    public func items(ofKind kind: MediaKind?) -> [Media] {
        guard let kind else { return items }
        return items.filter { MediaKind(contentType: $0.contentType) == kind }
    }

    /// True while a media is processed on the server: the screen polls until it is not.
    public var needsPolling: Bool {
        items.contains { $0.status == .processing || $0.status == .pendingUpload || $0.preview.status == .pending }
    }

    /// The preview status of a media, with its message (HEIC, video and audio are
    /// decoded on the device; the original is always kept).
    public func previewStatus(of media: Media) -> MediaPreviewStatus { media.previewStatus }

    /// Uploads a file copied into the upload directory: checksum, media record, chunks,
    /// confirmation. The record is persisted first, so the upload can resume after a crash.
    public func upload(_ source: FileMediaSource) async {
        let key = source.filename
        uploads[key] = .hashing
        do {
            let checksum = try await source.sha256()
            let created = try await service.createMedia(
                filename: source.filename, contentType: source.contentType, sizeBytes: source.sizeBytes,
                checksumSHA256: checksum, projectID: projectID
            )
            uploads[key] = nil
            let pending = PendingUpload(
                mediaID: created.media.id, localFile: source.url.lastPathComponent, filename: source.filename,
                contentType: source.contentType, sizeBytes: source.sizeBytes, projectID: projectID
            )
            try await queue.add(pending)
            items.insert(created.media, at: 0)
            await send(pending, source: source, target: created.target, from: 0)
        } catch {
            uploads[key] = .failed(UserMessage.from(error))
        }
    }

    /// At launch or when the network returns: resumes every pending upload from the
    /// server's received_bytes.
    public func resumePendingUploads() async {
        for pending in await queue.pending {
            do {
                let state = try await service.uploadState(mediaID: pending.mediaID)
                let url = uploadDirectory.appendingPathComponent(pending.localFile)
                let source = try FileMediaSource(url: url, contentType: pending.contentType)
                if let target = state.target {
                    await send(pending, source: source, target: target, from: state.receivedBytes)
                } else {
                    await confirm(pending)  // all bytes were received before the interruption
                }
            } catch let error as APIError where error.code == .notFound {
                try? await queue.remove(mediaID: pending.mediaID)  // deleted elsewhere
            } catch {
                uploads[pending.mediaID] = .failed(UserMessage.from(error))
            }
        }
    }

    private func send(_ pending: PendingUpload, source: FileMediaSource, target: UploadTarget, from offset: Int) async {
        let id = pending.mediaID
        uploads[id] = .uploading(progress: Double(offset) / Double(max(1, pending.sizeBytes)))
        do {
            _ = try await ResumableUploader(service: service).upload(
                mediaID: id, totalBytes: pending.sizeBytes, target: target, startingAt: offset,
                read: { try await source.read($0) },
                progress: { value in await MainActor.run { self.uploads[id] = .uploading(progress: value) } }
            )
            await confirm(pending)
        } catch {
            uploads[id] = .failed(UserMessage.from(error))
        }
    }

    private func confirm(_ pending: PendingUpload) async {
        uploads[pending.mediaID] = .confirming
        do {
            let completed = try await service.completeUpload(mediaID: pending.mediaID)
            try? await queue.remove(mediaID: pending.mediaID)
            try? FileManager.default.removeItem(at: uploadDirectory.appendingPathComponent(pending.localFile))
            uploads[pending.mediaID] = nil
            if let index = items.firstIndex(where: { $0.id == pending.mediaID }) {
                items[index] = completed.media
            } else {
                items.insert(completed.media, at: 0)
            }
        } catch {
            uploads[pending.mediaID] = .failed(UserMessage.from(error))
        }
    }

    private func load(cursor: String?) async {
        isLoading = true
        defer { isLoading = false }
        do {
            let page = try await service.listMedia(projectID: projectID, limit: Self.pageSize, cursor: cursor)
            if cursor == nil {
                items = page.items
            } else {
                let known = Set(items.map(\.id))
                items.append(contentsOf: page.items.filter { !known.contains($0.id) })
            }
            nextCursor = page.nextCursor
            hasLoaded = true
            loadError = nil
        } catch {
            let message = UserMessage.from(error)
            self.message = message
            loadError = message
        }
    }
}

/// The kind of a media, from its content type (library filter, icons, studio choice).
public enum MediaKind: String, CaseIterable, Sendable {
    case image, video, audio

    public init?(contentType: String) {
        let type = contentType.lowercased()
        if type.hasPrefix("image/") { self = .image }
        else if type.hasPrefix("video/") { self = .video }
        else if type.hasPrefix("audio/") { self = .audio }
        else { return nil }
    }

    public var title: String {
        switch self {
        case .image: "Photos"
        case .video: "Videos"
        case .audio: "Audio"
        }
    }
}
