import Foundation
import Observation

/// Image formats of an export. Encoding happens on the device (CoreImage/ImageIO), never on
/// the server; the original media is never changed.
public enum PhotoExportFormat: String, CaseIterable, Codable, Sendable {
    case jpeg, heic, png

    public var fileExtension: String {
        switch self {
        case .jpeg: "jpg"
        case .heic: "heic"
        case .png: "png"
        }
    }

    public var contentType: String {
        switch self {
        case .jpeg: "image/jpeg"
        case .heic: "image/heic"
        case .png: "image/png"
        }
    }

    /// PNG is lossless: it has no quality setting.
    public var hasQuality: Bool { self != .png }

    public var title: String {
        switch self {
        case .jpeg: "JPEG"
        case .heic: "HEIC"
        case .png: "PNG"
        }
    }
}

/// Where an export goes.
public enum PhotoExportDestinationKind: String, CaseIterable, Codable, Sendable {
    /// Saved into the Photos library (add-only permission).
    case photoLibrary
    /// A file in the app's export folder, offered through the share sheet (Files, AirDrop,
    /// Mail...).
    case shareSheet
}

/// The settings of an export.
public struct PhotoExportSettings: Equatable, Codable, Sendable {
    public var format: PhotoExportFormat
    /// Lossy compression quality, 0.1...1 (ignored for PNG).
    public var quality: Double
    /// Longest side in pixels, or nil for the full resolution of the edited image.
    public var maxPixelSize: Int?
    public var destination: PhotoExportDestinationKind

    public init(
        format: PhotoExportFormat = .jpeg, quality: Double = 0.9, maxPixelSize: Int? = nil,
        destination: PhotoExportDestinationKind = .photoLibrary
    ) {
        self.format = format
        self.quality = quality
        self.maxPixelSize = maxPixelSize
        self.destination = destination
    }

    public static let qualityRange: ClosedRange<Double> = 0.1...1
    public static let maxPixelSizeRange: ClosedRange<Int> = 256...16_384
    /// The size presets of the export sheet (nil: full resolution).
    public static let sizePresets: [Int?] = [nil, 4096, 2048, 1080]

    public var isValid: Bool {
        quality.isFinite && Self.qualityRange.contains(quality)
            && (maxPixelSize.map { Self.maxPixelSizeRange.contains($0) } ?? true)
    }

    /// The target size for a rendered image of `width` x `height`: never upscaled.
    public func outputSize(width: Int, height: Int) -> (width: Int, height: Int) {
        guard let maxPixelSize, width > 0, height > 0, max(width, height) > maxPixelSize else { return (width, height) }
        let scale = Double(maxPixelSize) / Double(max(width, height))
        return (max(1, Int((Double(width) * scale).rounded())), max(1, Int((Double(height) * scale).rounded())))
    }
}

/// The encoded file of an export.
public struct EncodedPhoto: Equatable, Sendable {
    public var data: Data
    public var pixelWidth: Int
    public var pixelHeight: Int

    public init(data: Data, pixelWidth: Int, pixelHeight: Int) {
        self.data = data
        self.pixelWidth = pixelWidth
        self.pixelHeight = pixelHeight
    }
}

/// Renders the edit plan over the decoded original and encodes it (the Apple
/// implementation is CoreImagePhotoExportEncoder; tests use a fake).
public protocol PhotoExportEncoder<Image>: Sendable {
    associatedtype Image: Sendable
    /// Whether this device can write the format (HEIC needs hardware support).
    func supports(_ format: PhotoExportFormat) -> Bool
    func encode(_ image: Image, plan: PhotoRenderPlan, settings: PhotoExportSettings) async throws -> EncodedPhoto
}

/// Saves an exported file into the Photos library (PhotoLibraryExportDestination on iOS).
public protocol PhotoLibrarySaving: Sendable {
    /// Throws PhotoExportError.photoLibraryDenied when the user refused access.
    func save(fileAt url: URL) async throws
}

public enum PhotoExportError: Error, Equatable, Sendable {
    case invalidSettings
    case formatNotSupported(PhotoExportFormat)
    case photoLibraryDenied
    case encodingFailed
}

/// One export of the queue.
public struct PhotoExportJob: Identifiable, Equatable, Sendable {
    public enum Status: Equatable, Sendable {
        case queued
        case rendering
        case saving
        /// Saved into Photos.
        case savedToLibrary
        /// The file is ready for the share sheet.
        case readyToShare(URL)
        case failed(UserMessage)
        case cancelled

        public var isFinished: Bool {
            switch self {
            case .queued, .rendering, .saving: false
            default: true
            }
        }
    }

    public let id: String
    public let projectID: String
    public let fileName: String
    public let settings: PhotoExportSettings
    /// The edit state exported (a snapshot: later edits do not change a queued export).
    public let state: PhotoEditState
    public internal(set) var status: Status = .queued

    public init(id: String, projectID: String, fileName: String, settings: PhotoExportSettings, state: PhotoEditState) {
        self.id = id
        self.projectID = projectID
        self.fileName = fileName
        self.settings = settings
        self.state = state
    }
}

/// The export queue of the photo studio: exports run one at a time, in order, on the
/// device. A queued export can be cancelled, a failed one retried; finished ones stay
/// listed until cleared. Files go into `directory` (tmp/Exports on iOS).
@Observable @MainActor
public final class PhotoExportQueue<Encoder: PhotoExportEncoder> {
    public private(set) var jobs: [PhotoExportJob] = []

    private let encoder: Encoder
    private let library: (any PhotoLibrarySaving)?
    private let directory: URL
    private let makeID: @Sendable () -> String
    private var images: [String: Encoder.Image] = [:]
    private var worker: Task<Void, Never>?

    public init(
        encoder: Encoder, library: (any PhotoLibrarySaving)?, directory: URL,
        makeID: @escaping @Sendable () -> String = { UUID().uuidString.lowercased() }
    ) {
        self.encoder = encoder
        self.library = library
        self.directory = directory
        self.makeID = makeID
    }

    public var isRunning: Bool { jobs.contains { $0.status == .rendering || $0.status == .saving } }
    public var activeCount: Int { jobs.filter { !$0.status.isFinished }.count }

    /// The formats offered by the export sheet on this device.
    public var availableFormats: [PhotoExportFormat] { PhotoExportFormat.allCases.filter(encoder.supports) }

    /// Whether the Photos destination exists (an app without the library service only shares).
    public var canSaveToLibrary: Bool { library != nil }

    /// Adds an export of `state` rendered over `image` (the decoded original). Returns the
    /// job id, or nil with the job failed at once when the settings cannot be honoured.
    @discardableResult
    public func enqueue(image: Encoder.Image, state: PhotoEditState, projectID: String, projectName: String, settings: PhotoExportSettings) -> String {
        let id = makeID()
        var job = PhotoExportJob(
            id: id, projectID: projectID, fileName: Self.fileName(projectName: projectName, format: settings.format, id: id),
            settings: settings, state: state
        )
        if let problem = check(settings) {
            job.status = .failed(UserMessage.from(problem))
            jobs.append(job)
            return id
        }
        images[id] = image
        jobs.append(job)
        startIfNeeded()
        return id
    }

    /// Cancels a queued export (a running one finishes: encoding cannot be interrupted).
    public func cancel(_ id: String) {
        guard let index = jobs.firstIndex(where: { $0.id == id }), jobs[index].status == .queued else { return }
        jobs[index].status = .cancelled
        images[id] = nil
    }

    /// Queues a failed export again (same settings and state), with its image if still known.
    public func retry(_ id: String, image: Encoder.Image? = nil) {
        guard let index = jobs.firstIndex(where: { $0.id == id }), case .failed = jobs[index].status else { return }
        if let image { images[id] = image }
        guard images[id] != nil, check(jobs[index].settings) == nil else { return }
        jobs[index].status = .queued
        startIfNeeded()
    }

    /// Removes the finished exports from the list (their shared files are deleted).
    public func clearFinished() {
        for job in jobs where job.status.isFinished {
            if case .readyToShare(let url) = job.status { try? FileManager.default.removeItem(at: url) }
            images[job.id] = nil
        }
        jobs.removeAll { $0.status.isFinished }
    }

    /// Waits until the queue is idle (tests, and the app before going to the background).
    public func waitUntilIdle() async {
        while let worker { await worker.value }
    }

    // MARK: Internals

    private func check(_ settings: PhotoExportSettings) -> PhotoExportError? {
        guard settings.isValid else { return .invalidSettings }
        guard encoder.supports(settings.format) else { return .formatNotSupported(settings.format) }
        if settings.destination == .photoLibrary, library == nil { return .photoLibraryDenied }
        return nil
    }

    private func startIfNeeded() {
        guard worker == nil else { return }
        worker = Task { [weak self] in
            while let self, let next = self.jobs.first(where: { $0.status == .queued }) {
                await self.run(next.id)
            }
            self?.worker = nil
        }
    }

    private func run(_ id: String) async {
        guard let index = jobs.firstIndex(where: { $0.id == id }), let image = images[id] else { return }
        let job = jobs[index]
        setStatus(id, .rendering)
        do {
            let encoded = try await encoder.encode(image, plan: PhotoRenderPlan(state: job.state), settings: job.settings)
            guard !encoded.data.isEmpty else { throw PhotoExportError.encodingFailed }
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let url = directory.appendingPathComponent(job.fileName)
            try encoded.data.write(to: url, options: .atomic)
            switch job.settings.destination {
            case .shareSheet:
                setStatus(id, .readyToShare(url))
            case .photoLibrary:
                setStatus(id, .saving)
                guard let library else { throw PhotoExportError.photoLibraryDenied }
                defer { try? FileManager.default.removeItem(at: url) }  // Photos keeps its own copy
                try await library.save(fileAt: url)
                setStatus(id, .savedToLibrary)
            }
            images[id] = nil
        } catch {
            setStatus(id, .failed(UserMessage.from(error)))  // the image is kept for a retry
        }
    }

    private func setStatus(_ id: String, _ status: PhotoExportJob.Status) {
        guard let index = jobs.firstIndex(where: { $0.id == id }) else { return }
        jobs[index].status = status
    }

    /// "<project name>-edited-<short id>.<ext>", reduced to safe characters.
    public static func fileName(projectName: String, format: PhotoExportFormat, id: String) -> String {
        var base = String(projectName.unicodeScalars.map { scalar -> Character in
            CharacterSet.alphanumerics.contains(scalar) || scalar == "-" || scalar == "_" ? Character(scalar) : "-"
        })
        while base.contains("--") { base = base.replacingOccurrences(of: "--", with: "-") }
        base = base.trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        if base.isEmpty { base = "photo" }
        base = String(base.prefix(60))
        let suffix = id.filter { $0.isLetter || $0.isNumber }.prefix(8)
        return "\(base)-edited-\(suffix).\(format.fileExtension)"
    }
}

extension UserMessage {
    static func export(_ error: PhotoExportError) -> UserMessage {
        switch error {
        case .invalidSettings:
            return .init(key: "export.invalid_settings", text: "These export settings are not valid.")
        case .formatNotSupported(let format):
            return .init(key: "export.format_not_supported", text: "This device cannot write \(format.title) images. Choose another format.")
        case .photoLibraryDenied:
            return .init(
                key: "export.photo_library_denied",
                text: "The app is not allowed to add photos. Allow it in Settings, or share the file instead."
            )
        case .encodingFailed:
            return .init(key: "export.encoding_failed", text: "The image could not be exported. The original is kept unchanged.")
        }
    }
}
