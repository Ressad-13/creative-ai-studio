import Foundation

/// The in and out points of a basic cut (audio trim, video clip trim), kept valid while
/// the user drags them: inside the media, in order, at least `minimumLengthMs` apart.
/// The operation values follow the backend: `outMs` nil means "to the end of the media".
public struct TrimRange: Equatable, Sendable {
    /// The shortest range a cut may leave.
    public static let minimumLengthMs = 100

    public private(set) var inMs: Int
    /// The out point; equal to the duration when the cut keeps the end.
    public private(set) var outMs: Int
    /// The media duration (Media.duration_ms, reported by the server or the device).
    public let durationMs: Int

    /// Nil when the duration is unknown or too short to cut: the UI then offers no trim
    /// (no guessed duration).
    public init?(inMs: Int, outMs: Int?, durationMs: Int?) {
        guard let durationMs, durationMs >= Self.minimumLengthMs else { return nil }
        self.durationMs = durationMs
        let start = min(max(0, inMs), durationMs - Self.minimumLengthMs)
        self.inMs = start
        self.outMs = min(durationMs, max(start + Self.minimumLengthMs, outMs ?? durationMs))
    }

    /// Moves the in point, kept before the out point.
    public mutating func setIn(_ value: Int) {
        inMs = min(max(0, value), outMs - Self.minimumLengthMs)
    }

    /// Moves the out point, kept after the in point and inside the media.
    public mutating func setOut(_ value: Int) {
        outMs = max(min(durationMs, value), inMs + Self.minimumLengthMs)
    }

    /// The out point as the operation sends it: nil when the end of the media is kept.
    public var operationOutMs: Int? { outMs == durationMs ? nil : outMs }

    public var lengthMs: Int { outMs - inMs }
    public var isTrimmed: Bool { inMs != 0 || outMs != durationMs }

    /// audio.trim with these points.
    public var audioOperation: AudioOperation { .trim(inMs: inMs, outMs: operationOutMs) }

    /// video.clip_trim of a clip with these source points (the clip keeps its position).
    public func videoOperation(clipID: String) -> VideoOperation {
        .clipTrim(clipID: clipID, inMs: inMs, outMs: operationOutMs)
    }

    /// "1:05.3" (minutes, seconds, tenths) for labels and VoiceOver values.
    public static func label(_ ms: Int) -> String {
        let tenths = max(0, ms) / 100
        let seconds = tenths / 10
        return String(format: "%d:%02d.%d", seconds / 60, seconds % 60, tenths % 10)
    }
}
