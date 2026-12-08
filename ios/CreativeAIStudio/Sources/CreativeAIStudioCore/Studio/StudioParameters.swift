import Foundation

/// Limits shared by the video and audio operation contracts
/// (backend/app/schemas/operations_parameters.py, operations_video.py, operations_audio.py).
public enum StudioLimits {
    /// The longest time value accepted anywhere (24 hours, in milliseconds).
    public static let maxTimeMs = 24 * 60 * 60 * 1000
    /// Any time point: 0...24 h.
    public static let timeRange: ClosedRange<Int> = 0...maxTimeMs
    /// An end point (out_ms, end_ms, at_ms): 1...24 h.
    public static let endRange: ClosedRange<Int> = 1...maxTimeMs
    /// Gain in decibels (0 = unchanged).
    public static let gainRange: ClosedRange<Double> = -60...12
}

/// Why a studio operation would be refused by the backend (422 invalid_operation_parameters).
public enum StudioOperationProblem: Equatable, Hashable, Sendable {
    /// No optional field set where at least one is required.
    case empty
    case outOfRange(String)
    case notFinite(String)
    /// An end point that is not after its start point.
    case endNotAfterStart(String)
    case invalidID(String)
    /// video.clip_split with new_clip_id == clip_id.
    case sameClipID
    case labelTooLong
}

public enum StudioOperationError: Error, Equatable, Sendable {
    case invalid([StudioOperationProblem])
}

public enum StudioStateError: Error, Equatable, Sendable {
    /// The server's state is of a newer contract than this app understands.
    case unsupportedSchemaVersion(namespace: String, version: Int)
}

/// A JSON value of an operation's parameters: lets an operation write explicit nulls
/// (out_ms: null = the end of the media) and omit absent optional fields.
enum ParameterValue: Encodable, Equatable {
    case null
    case bool(Bool)
    case int(Int)
    case double(Double)
    case string(String)

    func encode(to encoder: any Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let value): try c.encode(value)
        case .int(let value): try c.encode(value)
        case .double(let value): try c.encode(value)
        case .string(let value): try c.encode(value)
        }
    }

    static func optional(_ value: Int?) -> ParameterValue { value.map(ParameterValue.int) ?? .null }

    /// The parameters object with sorted keys (stable bytes).
    static func object(_ values: [String: ParameterValue]) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(values)
    }
}

enum StudioValidation {
    static func id(_ name: String, _ value: String, into problems: inout [StudioOperationProblem]) {
        if UUID(uuidString: value) == nil { problems.append(.invalidID(name)) }
    }

    static func time(_ name: String, _ value: Int?, _ range: ClosedRange<Int>, into problems: inout [StudioOperationProblem]) {
        if let value, !range.contains(value) { problems.append(.outOfRange(name)) }
    }

    static func number(_ name: String, _ value: Double?, _ range: ClosedRange<Double>, into problems: inout [StudioOperationProblem]) {
        guard let value else { return }
        if !value.isFinite {
            problems.append(.notFinite(name))
        } else if !range.contains(value) {
            problems.append(.outOfRange(name))
        }
    }

    /// The client's ids, lowercased like the server's str(uuid) (the state orders by it).
    static func normalized(_ id: String) -> String { id.lowercased() }
}
