import Foundation

/// A registered video operation (backend/app/schemas/operations_video.py,
/// VIDEO_OPERATION_TYPES). Values are absolute; clips are named by client-generated ids.
public enum VideoOperation: StudioOperation, Hashable {
    /// video.clip_add: a ready video media of the owner placed on a track.
    case clipAdd(clipID: String, mediaID: String, track: Int, startMs: Int, inMs: Int = 0, outMs: Int? = nil)
    /// video.clip_trim: new source points and, for a trim of the left edge, the new start.
    case clipTrim(clipID: String, inMs: Int, outMs: Int?, startMs: Int? = nil)
    /// video.clip_move: track and/or start (at least one).
    case clipMove(clipID: String, track: Int? = nil, startMs: Int? = nil)
    /// video.clip_split: cuts at a source point strictly inside the clip; `newClipID`
    /// gets the part after.
    case clipSplit(clipID: String, atMs: Int, newClipID: String)
    /// video.clip_remove (the media stays in the library).
    case clipRemove(clipID: String)
    /// video.clip_volume: gain (-60...12 dB) and/or muted (at least one).
    case clipVolume(clipID: String, gainDb: Double? = nil, muted: Bool? = nil)

    public static let registeredTypes: Set<String> = [
        "video.clip_add", "video.clip_trim", "video.clip_move", "video.clip_split", "video.clip_remove",
        "video.clip_volume",
    ]

    public var type: String {
        switch self {
        case .clipAdd: "video.clip_add"
        case .clipTrim: "video.clip_trim"
        case .clipMove: "video.clip_move"
        case .clipSplit: "video.clip_split"
        case .clipRemove: "video.clip_remove"
        case .clipVolume: "video.clip_volume"
        }
    }

    /// The problems the backend would refuse with 422 invalid_operation_parameters.
    public var problems: [StudioOperationProblem] {
        var p: [StudioOperationProblem] = []
        typealias V = StudioValidation
        func points(_ inMs: Int, _ outMs: Int?) {
            V.time("in_ms", inMs, StudioLimits.timeRange, into: &p)
            V.time("out_ms", outMs, StudioLimits.endRange, into: &p)
            if let outMs, outMs <= inMs { p.append(.endNotAfterStart("out_ms")) }
        }
        switch self {
        case .clipAdd(let clipID, let mediaID, let track, let startMs, let inMs, let outMs):
            V.id("clip_id", clipID, into: &p)
            V.id("media_id", mediaID, into: &p)
            V.time("track", track, VideoEditState.trackRange, into: &p)
            V.time("start_ms", startMs, StudioLimits.timeRange, into: &p)
            points(inMs, outMs)
        case .clipTrim(let clipID, let inMs, let outMs, let startMs):
            V.id("clip_id", clipID, into: &p)
            points(inMs, outMs)
            V.time("start_ms", startMs, StudioLimits.timeRange, into: &p)
        case .clipMove(let clipID, let track, let startMs):
            V.id("clip_id", clipID, into: &p)
            if track == nil, startMs == nil { p.append(.empty) }
            V.time("track", track, VideoEditState.trackRange, into: &p)
            V.time("start_ms", startMs, StudioLimits.timeRange, into: &p)
        case .clipSplit(let clipID, let atMs, let newClipID):
            V.id("clip_id", clipID, into: &p)
            V.id("new_clip_id", newClipID, into: &p)
            V.time("at_ms", atMs, StudioLimits.endRange, into: &p)
            if UUID(uuidString: clipID) != nil, UUID(uuidString: clipID) == UUID(uuidString: newClipID) {
                p.append(.sameClipID)
            }
        case .clipRemove(let clipID):
            V.id("clip_id", clipID, into: &p)
        case .clipVolume(let clipID, let gainDb, let muted):
            V.id("clip_id", clipID, into: &p)
            if gainDb == nil, muted == nil { p.append(.empty) }
            V.number("gain_db", gainDb, StudioLimits.gainRange, into: &p)
        }
        return p
    }

    public var isValid: Bool { problems.isEmpty }

    /// The `parameters` JSON object with exactly the backend's keys: optional fields
    /// that are not set are omitted; out_ms is always written (null = end of the media)
    /// where the backend requires it.
    public func parametersJSON() throws -> Data {
        guard isValid else { throw StudioOperationError.invalid(problems) }
        let id = StudioValidation.normalized
        var v: [String: ParameterValue] = [:]
        switch self {
        case .clipAdd(let clipID, let mediaID, let track, let startMs, let inMs, let outMs):
            v = ["clip_id": .string(id(clipID)), "media_id": .string(id(mediaID)), "track": .int(track),
                 "start_ms": .int(startMs), "in_ms": .int(inMs), "out_ms": .optional(outMs)]
        case .clipTrim(let clipID, let inMs, let outMs, let startMs):
            v = ["clip_id": .string(id(clipID)), "in_ms": .int(inMs), "out_ms": .optional(outMs)]
            if let startMs { v["start_ms"] = .int(startMs) }
        case .clipMove(let clipID, let track, let startMs):
            v = ["clip_id": .string(id(clipID))]
            if let track { v["track"] = .int(track) }
            if let startMs { v["start_ms"] = .int(startMs) }
        case .clipSplit(let clipID, let atMs, let newClipID):
            v = ["clip_id": .string(id(clipID)), "at_ms": .int(atMs), "new_clip_id": .string(id(newClipID))]
        case .clipRemove(let clipID):
            v = ["clip_id": .string(id(clipID))]
        case .clipVolume(let clipID, let gainDb, let muted):
            v = ["clip_id": .string(id(clipID))]
            if let gainDb { v["gain_db"] = .double(gainDb) }
            if let muted { v["muted"] = .bool(muted) }
        }
        return try ParameterValue.object(v)
    }
}
