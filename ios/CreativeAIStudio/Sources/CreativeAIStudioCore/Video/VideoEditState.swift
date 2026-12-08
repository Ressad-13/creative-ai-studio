import CreativeAIStudioClient
import Foundation

/// The video timeline of a project, mirroring the backend's VideoState
/// (GET /api/v1/projects/{id}/video-state, backend/app/services/projects_video.py,
/// schema_version 1). Clips are named by client-generated ids; times are integers in
/// milliseconds; `outMs` nil means the end of the media. The media are never changed.
public struct VideoEditState: Codable, Equatable, Hashable, Sendable {
    public static let supportedSchemaVersion = 1
    /// At most this many clips on a timeline (MAX_CLIPS).
    public static let maxClips = 500
    /// Tracks 0...7 (TRACK_COUNT = 8), 0 at the top.
    public static let trackRange: ClosedRange<Int> = 0...7

    /// Ordered by track, start_ms, then clip_id (the server's order).
    public private(set) var clips: [VideoClip]

    public init(clips: [VideoClip] = []) {
        self.clips = clips.sorted(by: VideoClip.timelineOrder)
    }

    public static let emptyTimeline = VideoEditState()

    /// End of the last clip, 0 for an empty timeline, nil when a clip's end is unknown.
    public var durationMs: Int? {
        var longest = 0
        for clip in clips {
            guard let end = clip.endMs else { return nil }
            longest = max(longest, end)
        }
        return longest
    }

    public func clip(_ id: String) -> VideoClip? {
        let id = StudioValidation.normalized(id)
        return clips.first { $0.clipID == id }
    }

    /// Clips of one track, in timeline order.
    public func clips(onTrack track: Int) -> [VideoClip] { clips.filter { $0.track == track } }

    enum CodingKeys: String, CodingKey { case clips }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(clips: try c.decodeIfPresent([VideoClip].self, forKey: .clips) ?? [])
    }

    mutating func replace(_ clips: [VideoClip]) { self.clips = clips.sorted(by: VideoClip.timelineOrder) }
}

/// One clip of the timeline (VideoClipState).
public struct VideoClip: Codable, Equatable, Hashable, Sendable, Identifiable {
    public var id: String { clipID }
    public var clipID: String
    /// It may have been deleted from the library since.
    public var mediaID: String
    public var track: Int
    /// Position on the timeline.
    public var startMs: Int
    /// Source in point.
    public var inMs: Int
    /// Source out point; nil = the end of the media.
    public var outMs: Int?
    public var gainDb: Double
    public var muted: Bool

    public init(
        clipID: String, mediaID: String, track: Int, startMs: Int, inMs: Int = 0, outMs: Int? = nil,
        gainDb: Double = 0, muted: Bool = false
    ) {
        self.clipID = StudioValidation.normalized(clipID)
        self.mediaID = StudioValidation.normalized(mediaID)
        self.track = track
        self.startMs = startMs
        self.inMs = inMs
        self.outMs = outMs
        self.gainDb = gainDb
        self.muted = muted
    }

    /// out_ms - in_ms, or nil when out_ms is nil.
    public var durationMs: Int? { outMs.map { $0 - inMs } }
    /// start_ms + duration_ms, or nil.
    public var endMs: Int? { durationMs.map { startMs + $0 } }

    /// True when `atMs` (a source point) lies strictly between the in and out points.
    public func contains(sourcePoint atMs: Int) -> Bool {
        inMs < atMs && (outMs.map { atMs < $0 } ?? true)
    }

    static func timelineOrder(_ a: VideoClip, _ b: VideoClip) -> Bool {
        (a.track, a.startMs, a.clipID) < (b.track, b.startMs, b.clipID)
    }

    enum CodingKeys: String, CodingKey {
        case clipID = "clip_id", mediaID = "media_id", track, startMs = "start_ms", inMs = "in_ms", outMs = "out_ms"
        case durationMs = "duration_ms", endMs = "end_ms", gainDb = "gain_db", muted
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            clipID: try c.decode(String.self, forKey: .clipID),
            mediaID: try c.decode(String.self, forKey: .mediaID),
            track: try c.decode(Int.self, forKey: .track),
            startMs: try c.decode(Int.self, forKey: .startMs),
            inMs: try c.decodeIfPresent(Int.self, forKey: .inMs) ?? 0,
            outMs: try c.decodeIfPresent(Int.self, forKey: .outMs),
            gainDb: try c.decodeIfPresent(Double.self, forKey: .gainDb) ?? 0,
            muted: try c.decodeIfPresent(Bool.self, forKey: .muted) ?? false
        )
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(clipID, forKey: .clipID)
        try c.encode(mediaID, forKey: .mediaID)
        try c.encode(track, forKey: .track)
        try c.encode(startMs, forKey: .startMs)
        try c.encode(inMs, forKey: .inMs)
        try c.encode(outMs, forKey: .outMs)
        try c.encode(durationMs, forKey: .durationMs)
        try c.encode(endMs, forKey: .endMs)
        try c.encode(gainDb, forKey: .gainDb)
        try c.encode(muted, forKey: .muted)
    }
}

extension VideoEditState: EditableState {
    public typealias Operation = VideoOperation
    public static var empty: VideoEditState { .emptyTimeline }
    public static var messageNamespace: String { "video" }

    /// The timeline after an operation, like the backend's replay (_apply): an operation
    /// that cannot apply (unknown clip, id already used, split point outside the clip,
    /// too many clips) changes nothing.
    public func applying(_ operation: VideoOperation) -> VideoEditState {
        guard operation.isValid, refusalCode(of: operation) == nil else { return self }
        var clips = self.clips
        func index(_ id: String) -> Int? { clips.firstIndex { $0.clipID == StudioValidation.normalized(id) } }
        switch operation {
        case .clipAdd(let clipID, let mediaID, let track, let startMs, let inMs, let outMs):
            clips.append(VideoClip(clipID: clipID, mediaID: mediaID, track: track, startMs: startMs, inMs: inMs, outMs: outMs))
        case .clipTrim(let clipID, let inMs, let outMs, let startMs):
            guard let i = index(clipID) else { return self }
            clips[i].inMs = inMs
            clips[i].outMs = outMs
            if let startMs { clips[i].startMs = startMs }
        case .clipMove(let clipID, let track, let startMs):
            guard let i = index(clipID) else { return self }
            if let track { clips[i].track = track }
            if let startMs { clips[i].startMs = startMs }
        case .clipSplit(let clipID, let atMs, let newClipID):
            guard let i = index(clipID) else { return self }
            var after = clips[i]
            after.clipID = StudioValidation.normalized(newClipID)
            after.startMs = clips[i].startMs + (atMs - clips[i].inMs)
            after.inMs = atMs
            clips[i].outMs = atMs
            clips.append(after)
        case .clipRemove(let clipID):
            guard let i = index(clipID) else { return self }
            clips.remove(at: i)
        case .clipVolume(let clipID, let gainDb, let muted):
            guard let i = index(clipID) else { return self }
            if let gainDb { clips[i].gainDb = gainDb }
            if let muted { clips[i].muted = muted }
        }
        var next = self
        next.replace(clips)
        return next
    }

    public func refusal(of operation: VideoOperation) -> UserMessage? {
        switch refusalCode(of: operation) {
        case nil: nil
        case .clipAlreadyExists: UserMessage(key: "video.clip_already_exists", text: "A clip with this id is already on the timeline.")
        case .tooManyClips: UserMessage(key: "video.too_many_clips", text: "A timeline holds at most \(Self.maxClips) clips.")
        case .clipNotFound: UserMessage(key: "video.clip_not_found", text: "This clip is no longer on the timeline.")
        case .timeOutsideClip: UserMessage(key: "video.time_outside_clip", text: "Choose a point inside the clip to split it.")
        default: nil
        }
    }

    /// The backend's check_video_operation against the timeline (media checks excepted:
    /// the server knows the media's type, status and duration).
    func refusalCode(of operation: VideoOperation) -> APIErrorCode? {
        switch operation {
        case .clipAdd(let clipID, _, _, _, _, _):
            if clip(clipID) != nil { return .clipAlreadyExists }
            if clips.count >= Self.maxClips { return .tooManyClips }
            return nil
        case .clipSplit(let clipID, let atMs, let newClipID):
            guard let current = clip(clipID) else { return .clipNotFound }
            if clip(newClipID) != nil { return .clipAlreadyExists }
            if clips.count >= Self.maxClips { return .tooManyClips }
            return current.contains(sourcePoint: atMs) ? nil : .timeOutsideClip
        case .clipTrim(let clipID, _, _, _), .clipMove(let clipID, _, _), .clipRemove(let clipID),
            .clipVolume(let clipID, _, _):
            return clip(clipID) == nil ? .clipNotFound : nil
        }
    }
}

extension StateSnapshot where State == VideoEditState {
    /// Maps the API's VideoState; refuses a schema_version this client does not know.
    public init(_ response: VideoStateResponse) throws {
        guard response.schemaVersion == VideoEditState.supportedSchemaVersion else {
            throw StudioStateError.unsupportedSchemaVersion(namespace: "video", version: response.schemaVersion)
        }
        let clips = response.clips.map {
            VideoClip(
                clipID: $0.clipId, mediaID: $0.mediaId, track: $0.track, startMs: $0.startMs, inMs: $0.inMs,
                outMs: $0.outMs, gainDb: $0.gainDb, muted: $0.muted
            )
        }
        self.init(
            projectID: response.projectId, schemaVersion: response.schemaVersion, headSequence: response.headSequence,
            state: VideoEditState(clips: clips), appliedSequences: response.appliedSequences,
            ignoredSequences: response.ignoredSequences
        )
    }
}

public typealias VideoStateSnapshot = StateSnapshot<VideoEditState>
