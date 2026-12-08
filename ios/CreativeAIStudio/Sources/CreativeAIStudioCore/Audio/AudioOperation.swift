import Foundation

/// A registered audio operation (backend/app/schemas/operations_audio.py,
/// AUDIO_OPERATION_TYPES). Values are absolute; regions are named by client-generated ids.
public enum AudioOperation: StudioOperation, Hashable {
    /// audio.source: a ready audio media of the owner.
    case source(mediaID: String)
    /// audio.gain: -60...12 dB (0 = unchanged).
    case gain(Double)
    /// audio.fade: fade-in and/or fade-out length (0...600000 ms; at least one).
    case fade(fadeInMs: Int? = nil, fadeOutMs: Int? = nil)
    /// audio.trim: in and out points (out nil = the end; (0, nil) removes the trim).
    case trim(inMs: Int, outMs: Int?)
    /// audio.region_set: creates or replaces a region (start < end, optional label).
    case regionSet(regionID: String, startMs: Int, endMs: Int, label: String? = nil)
    /// audio.region_remove.
    case regionRemove(regionID: String)

    public static let registeredTypes: Set<String> = [
        "audio.source", "audio.gain", "audio.fade", "audio.trim", "audio.region_set", "audio.region_remove",
    ]

    public var type: String {
        switch self {
        case .source: "audio.source"
        case .gain: "audio.gain"
        case .fade: "audio.fade"
        case .trim: "audio.trim"
        case .regionSet: "audio.region_set"
        case .regionRemove: "audio.region_remove"
        }
    }

    /// The label as the server stores it: surrounding whitespace removed, empty = none.
    static func normalizedLabel(_ label: String?) -> String? {
        guard let trimmed = label?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        return trimmed
    }

    public var problems: [StudioOperationProblem] {
        var p: [StudioOperationProblem] = []
        typealias V = StudioValidation
        switch self {
        case .source(let mediaID):
            V.id("media_id", mediaID, into: &p)
        case .gain(let gainDb):
            V.number("gain_db", gainDb, StudioLimits.gainRange, into: &p)
        case .fade(let fadeInMs, let fadeOutMs):
            if fadeInMs == nil, fadeOutMs == nil { p.append(.empty) }
            V.time("fade_in_ms", fadeInMs, AudioEditState.fadeRange, into: &p)
            V.time("fade_out_ms", fadeOutMs, AudioEditState.fadeRange, into: &p)
        case .trim(let inMs, let outMs):
            V.time("in_ms", inMs, StudioLimits.timeRange, into: &p)
            V.time("out_ms", outMs, StudioLimits.endRange, into: &p)
            if let outMs, outMs <= inMs { p.append(.endNotAfterStart("out_ms")) }
        case .regionSet(let regionID, let startMs, let endMs, let label):
            V.id("region_id", regionID, into: &p)
            V.time("start_ms", startMs, StudioLimits.timeRange, into: &p)
            V.time("end_ms", endMs, StudioLimits.endRange, into: &p)
            if endMs <= startMs { p.append(.endNotAfterStart("end_ms")) }
            // Python counts code points (len), after strip().
            if let label = Self.normalizedLabel(label), label.unicodeScalars.count > AudioEditState.maxLabelLength {
                p.append(.labelTooLong)
            }
        case .regionRemove(let regionID):
            V.id("region_id", regionID, into: &p)
        }
        return p
    }

    public var isValid: Bool { problems.isEmpty }

    public func parametersJSON() throws -> Data {
        guard isValid else { throw StudioOperationError.invalid(problems) }
        let id = StudioValidation.normalized
        var v: [String: ParameterValue] = [:]
        switch self {
        case .source(let mediaID):
            v = ["media_id": .string(id(mediaID))]
        case .gain(let gainDb):
            v = ["gain_db": .double(gainDb)]
        case .fade(let fadeInMs, let fadeOutMs):
            if let fadeInMs { v["fade_in_ms"] = .int(fadeInMs) }
            if let fadeOutMs { v["fade_out_ms"] = .int(fadeOutMs) }
        case .trim(let inMs, let outMs):
            v = ["in_ms": .int(inMs), "out_ms": .optional(outMs)]
        case .regionSet(let regionID, let startMs, let endMs, let label):
            v = ["region_id": .string(id(regionID)), "start_ms": .int(startMs), "end_ms": .int(endMs)]
            if let label = Self.normalizedLabel(label) { v["label"] = .string(label) }
        case .regionRemove(let regionID):
            v = ["region_id": .string(id(regionID))]
        }
        return try ParameterValue.object(v)
    }
}
