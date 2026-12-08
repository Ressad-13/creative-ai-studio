import CreativeAIStudioClient
import Foundation

/// The audio edit state of a project, mirroring the backend's AudioState
/// (GET /api/v1/projects/{id}/audio-state, backend/app/services/projects_audio.py,
/// schema_version 1): one source recording, gain, fades, trim and labelled regions.
/// Times are integers in milliseconds of the source; the recording is never changed.
public struct AudioEditState: Codable, Equatable, Hashable, Sendable {
    public static let supportedSchemaVersion = 1
    /// At most this many regions (MAX_REGIONS).
    public static let maxRegions = 500
    /// Fades: 0...10 min (0 = none).
    public static let fadeRange: ClosedRange<Int> = 0...(10 * 60 * 1000)
    /// Region labels: at most 100 characters after trimming.
    public static let maxLabelLength = 100

    /// Media of the effective audio.source, or nil. It may have been deleted since.
    public var sourceMediaID: String?
    public var gainDb: Double
    public var fade: Fade
    public var trim: Trim
    /// Ordered by start_ms, then region_id (the server's order).
    public private(set) var regions: [AudioRegion]

    public init(sourceMediaID: String? = nil, gainDb: Double = 0, fade: Fade = .init(), trim: Trim = .init(), regions: [AudioRegion] = []) {
        self.sourceMediaID = sourceMediaID.map(StudioValidation.normalized)
        self.gainDb = gainDb
        self.fade = fade
        self.trim = trim
        self.regions = regions.sorted(by: AudioRegion.order)
    }

    public static let unedited = AudioEditState()

    public func region(_ id: String) -> AudioRegion? {
        let id = StudioValidation.normalized(id)
        return regions.first { $0.regionID == id }
    }

    public struct Fade: Codable, Equatable, Hashable, Sendable {
        public var fadeInMs: Int
        public var fadeOutMs: Int

        public init(fadeInMs: Int = 0, fadeOutMs: Int = 0) {
            self.fadeInMs = fadeInMs
            self.fadeOutMs = fadeOutMs
        }

        enum CodingKeys: String, CodingKey { case fadeInMs = "fade_in_ms", fadeOutMs = "fade_out_ms" }
    }

    public struct Trim: Codable, Equatable, Hashable, Sendable {
        public var inMs: Int
        /// Nil = the end of the media.
        public var outMs: Int?

        public init(inMs: Int = 0, outMs: Int? = nil) {
            self.inMs = inMs
            self.outMs = outMs
        }

        public var isTrimmed: Bool { inMs != 0 || outMs != nil }

        enum CodingKeys: String, CodingKey { case inMs = "in_ms", outMs = "out_ms" }

        public func encode(to encoder: any Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(inMs, forKey: .inMs)
            try c.encode(outMs, forKey: .outMs)
        }
    }

    enum CodingKeys: String, CodingKey {
        case sourceMediaID = "source_media_id", gainDb = "gain_db", fade, trim, regions
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            sourceMediaID: try c.decodeIfPresent(String.self, forKey: .sourceMediaID),
            gainDb: try c.decodeIfPresent(Double.self, forKey: .gainDb) ?? 0,
            fade: try c.decodeIfPresent(Fade.self, forKey: .fade) ?? .init(),
            trim: try c.decodeIfPresent(Trim.self, forKey: .trim) ?? .init(),
            regions: try c.decodeIfPresent([AudioRegion].self, forKey: .regions) ?? []
        )
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(sourceMediaID, forKey: .sourceMediaID)
        try c.encode(gainDb, forKey: .gainDb)
        try c.encode(fade, forKey: .fade)
        try c.encode(trim, forKey: .trim)
        try c.encode(regions, forKey: .regions)
    }
}

/// A labelled range of the source (AudioRegionState).
public struct AudioRegion: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String { regionID }
    public var regionID: String
    public var startMs: Int
    public var endMs: Int
    public var label: String?

    public init(regionID: String, startMs: Int, endMs: Int, label: String? = nil) {
        self.regionID = StudioValidation.normalized(regionID)
        self.startMs = startMs
        self.endMs = endMs
        self.label = label
    }

    static func order(_ a: AudioRegion, _ b: AudioRegion) -> Bool { (a.startMs, a.regionID) < (b.startMs, b.regionID) }

    enum CodingKeys: String, CodingKey { case regionID = "region_id", startMs = "start_ms", endMs = "end_ms", label }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            regionID: try c.decode(String.self, forKey: .regionID), startMs: try c.decode(Int.self, forKey: .startMs),
            endMs: try c.decode(Int.self, forKey: .endMs), label: try c.decodeIfPresent(String.self, forKey: .label)
        )
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(regionID, forKey: .regionID)
        try c.encode(startMs, forKey: .startMs)
        try c.encode(endMs, forKey: .endMs)
        try c.encode(label, forKey: .label)
    }
}

extension AudioEditState: EditableState {
    public typealias Operation = AudioOperation
    public static var empty: AudioEditState { .unedited }
    public static var messageNamespace: String { "audio" }

    /// The state after an operation, like the backend's replay (_apply): a removal of an
    /// unknown region, or a new region beyond the limit, changes nothing.
    public func applying(_ operation: AudioOperation) -> AudioEditState {
        guard operation.isValid, refusal(of: operation) == nil else { return self }
        var next = self
        switch operation {
        case .source(let mediaID):
            next.sourceMediaID = StudioValidation.normalized(mediaID)
        case .gain(let gainDb):
            next.gainDb = gainDb
        case .fade(let fadeInMs, let fadeOutMs):
            if let fadeInMs { next.fade.fadeInMs = fadeInMs }
            if let fadeOutMs { next.fade.fadeOutMs = fadeOutMs }
        case .trim(let inMs, let outMs):
            next.trim = Trim(inMs: inMs, outMs: outMs)
        case .regionSet(let regionID, let startMs, let endMs, let label):
            let id = StudioValidation.normalized(regionID)
            var regions = next.regions.filter { $0.regionID != id }
            regions.append(AudioRegion(regionID: id, startMs: startMs, endMs: endMs, label: AudioOperation.normalizedLabel(label)))
            next.regions = regions.sorted(by: AudioRegion.order)
        case .regionRemove(let regionID):
            let id = StudioValidation.normalized(regionID)
            next.regions.removeAll { $0.regionID == id }
        }
        return next
    }

    public func refusal(of operation: AudioOperation) -> UserMessage? {
        switch operation {
        case .regionRemove(let regionID) where region(regionID) == nil:
            UserMessage(key: "audio.region_not_found", text: "This region no longer exists.")
        case .regionSet(let regionID, _, _, _) where region(regionID) == nil && regions.count >= Self.maxRegions:
            UserMessage(key: "audio.too_many_regions", text: "An audio project holds at most \(Self.maxRegions) regions.")
        default:
            nil
        }
    }
}

extension StateSnapshot where State == AudioEditState {
    /// Maps the API's AudioState; refuses a schema_version this client does not know.
    public init(_ response: AudioStateResponse) throws {
        guard response.schemaVersion == AudioEditState.supportedSchemaVersion else {
            throw StudioStateError.unsupportedSchemaVersion(namespace: "audio", version: response.schemaVersion)
        }
        let state = AudioEditState(
            sourceMediaID: response.sourceMediaId, gainDb: response.gainDb,
            fade: .init(fadeInMs: response.fade.fadeInMs, fadeOutMs: response.fade.fadeOutMs),
            trim: .init(inMs: response.trim.inMs, outMs: response.trim.outMs),
            regions: response.regions.map {
                AudioRegion(regionID: $0.regionId, startMs: $0.startMs, endMs: $0.endMs, label: $0.label)
            }
        )
        self.init(
            projectID: response.projectId, schemaVersion: response.schemaVersion, headSequence: response.headSequence,
            state: state, appliedSequences: response.appliedSequences, ignoredSequences: response.ignoredSequences
        )
    }
}

public typealias AudioStateSnapshot = StateSnapshot<AudioEditState>
