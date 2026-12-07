import Foundation

/// An upload that has a media record on the server but may not be finished. Persisted so
/// that an upload interrupted by the app being closed resumes at the next launch, from the
/// server's received_bytes.
public struct PendingUpload: Codable, Equatable, Sendable, Identifiable {
    public var id: String { mediaID }
    public var mediaID: String
    /// Path of the local copy, relative to the upload directory of the app.
    public var localFile: String
    public var filename: String
    public var contentType: String
    public var sizeBytes: Int
    public var projectID: String?

    public init(mediaID: String, localFile: String, filename: String, contentType: String, sizeBytes: Int, projectID: String?) {
        self.mediaID = mediaID
        self.localFile = localFile
        self.filename = filename
        self.contentType = contentType
        self.sizeBytes = sizeBytes
        self.projectID = projectID
    }
}

/// Persistent list of pending uploads (a JSON file in Application Support on iOS).
public actor UploadQueue {
    private let file: URL
    private var items: [PendingUpload]

    public init(file: URL) {
        self.file = file
        self.items = (try? JSONDecoder().decode([PendingUpload].self, from: Data(contentsOf: file))) ?? []
    }

    public var pending: [PendingUpload] { items }

    public func add(_ upload: PendingUpload) throws {
        items.removeAll { $0.mediaID == upload.mediaID }
        items.append(upload)
        try persist()
    }

    public func remove(mediaID: String) throws {
        items.removeAll { $0.mediaID == mediaID }
        try persist()
    }

    private func persist() throws {
        try FileManager.default.createDirectory(
            at: file.deletingLastPathComponent(), withIntermediateDirectories: true
        )
        try JSONEncoder().encode(items).write(to: file, options: .atomic)
    }
}
