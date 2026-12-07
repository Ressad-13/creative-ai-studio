import Foundation

/// A registered photo operation (backend/app/schemas/operations_photo.py, PHOTO_OPERATION_TYPES).
///
/// Values are absolute: an operation sets the fields it names and leaves the others as
/// they were; a crop replaces the whole crop. That makes a retry harmless and lets the
/// client apply an edit locally before the server confirms it.
public enum PhotoOperation: Equatable, Hashable, Sendable {
    /// photo.source: the image the edits apply to (an image media of the owner, ready).
    case source(mediaID: String)
    /// photo.adjust: a non-empty subset of the adjust fields.
    case adjust([PhotoEditState.Adjustments.Field: Double])
    /// photo.crop: the whole crop rectangle (normalized to the source) and aspect ratio.
    case crop(PhotoEditState.Crop)
    /// photo.rotate: quarter turns and/or fine angle (at least one).
    case rotate(quarterTurns: Int? = nil, angle: Double? = nil)
    /// photo.flip: horizontal and/or vertical (at least one).
    case flip(horizontal: Bool? = nil, vertical: Bool? = nil)

    /// The operation types the backend validates. Any other photo.* type is refused
    /// (422 unknown_operation_type), so the client never sends one.
    public static let registeredTypes: Set<String> = [
        "photo.source", "photo.adjust", "photo.crop", "photo.rotate", "photo.flip",
    ]

    /// The namespaced type sent as ProjectOperationCreate.type.
    public var type: String {
        switch self {
        case .source: "photo.source"
        case .adjust: "photo.adjust"
        case .crop: "photo.crop"
        case .rotate: "photo.rotate"
        case .flip: "photo.flip"
        }
    }

    // MARK: Validation (same rules as the backend's pydantic models)

    /// The problems the backend would refuse with 422 invalid_operation_parameters;
    /// empty when the operation is valid.
    public var problems: [PhotoOperationProblem] {
        var problems: [PhotoOperationProblem] = []
        func check(_ name: String, _ value: Double, _ range: ClosedRange<Double>) {
            if !value.isFinite {
                problems.append(.notFinite(name))
            } else if !range.contains(value) {
                problems.append(.outOfRange(name))
            }
        }
        switch self {
        case .source(let mediaID):
            if UUID(uuidString: mediaID) == nil { problems.append(.invalidMediaID) }
        case .adjust(let values):
            if values.isEmpty { problems.append(.empty) }
            for field in PhotoEditState.Adjustments.Field.allCases {
                if let value = values[field] { check(field.rawValue, value, field.range) }
            }
        case .crop(let crop):
            check("x", crop.x, 0...1)
            check("y", crop.y, 0...1)
            for (name, value) in [("width", crop.width), ("height", crop.height)] {
                if !value.isFinite {
                    problems.append(.notFinite(name))
                } else if !(value > 0 && value <= 1) {
                    problems.append(.outOfRange(name))
                }
            }
            if problems.isEmpty, crop.x + crop.width > 1 + 1e-9 || crop.y + crop.height > 1 + 1e-9 {
                problems.append(.cropOutsideImage)
            }
            if let ratio = crop.aspectRatio, !Self.isValidAspectRatio(ratio) {
                problems.append(.invalidAspectRatio)
            }
        case .rotate(let quarterTurns, let angle):
            if quarterTurns == nil, angle == nil { problems.append(.empty) }
            if let quarterTurns, !PhotoEditState.quarterTurnsRange.contains(quarterTurns) {
                problems.append(.outOfRange("quarter_turns"))
            }
            if let angle { check("angle", angle, PhotoEditState.angleRange) }
        case .flip(let horizontal, let vertical):
            if horizontal == nil, vertical == nil { problems.append(.empty) }
        }
        return problems
    }

    public var isValid: Bool { problems.isEmpty }

    /// "W:H" with integers 1...999 without leading zero (^[1-9][0-9]{0,2}:[1-9][0-9]{0,2}$).
    public static func isValidAspectRatio(_ value: String) -> Bool {
        let parts = value.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 2 else { return false }
        return parts.allSatisfy { part in
            (1...3).contains(part.count) && part.first != "0" && part.allSatisfy { $0.isASCII && $0.isNumber }
        }
    }

    // MARK: JSON parameters

    /// The `parameters` JSON object, with exactly the backend's keys (sorted, so the bytes
    /// are stable). Throws PhotoOperationError.invalid when the operation is not valid.
    public func parametersJSON() throws -> Data {
        guard isValid else { throw PhotoOperationError.invalid(problems) }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(Parameters(operation: self))
    }

    private struct Parameters: Encodable {
        let operation: PhotoOperation

        struct Key: CodingKey {
            var stringValue: String
            var intValue: Int? { nil }
            init(_ string: String) { stringValue = string }
            init?(stringValue: String) { self.stringValue = stringValue }
            init?(intValue: Int) { nil }
        }

        func encode(to encoder: any Encoder) throws {
            var c = encoder.container(keyedBy: Key.self)
            switch operation {
            case .source(let mediaID):
                try c.encode(mediaID, forKey: Key("media_id"))
            case .adjust(let values):
                for (field, value) in values { try c.encode(value, forKey: Key(field.rawValue)) }
            case .crop(let crop):
                try c.encode(crop.x, forKey: Key("x"))
                try c.encode(crop.y, forKey: Key("y"))
                try c.encode(crop.width, forKey: Key("width"))
                try c.encode(crop.height, forKey: Key("height"))
                try c.encode(crop.aspectRatio, forKey: Key("aspect_ratio"))  // null: free crop
            case .rotate(let quarterTurns, let angle):
                try c.encodeIfPresent(quarterTurns, forKey: Key("quarter_turns"))
                try c.encodeIfPresent(angle, forKey: Key("angle"))
            case .flip(let horizontal, let vertical):
                try c.encodeIfPresent(horizontal, forKey: Key("horizontal"))
                try c.encodeIfPresent(vertical, forKey: Key("vertical"))
            }
        }
    }
}

/// Why an operation would be refused by the backend.
public enum PhotoOperationProblem: Equatable, Hashable, Sendable {
    /// No parameter (photo.adjust, photo.rotate and photo.flip need at least one).
    case empty
    case outOfRange(String)
    case notFinite(String)
    /// x + width > 1 or y + height > 1.
    case cropOutsideImage
    case invalidAspectRatio
    case invalidMediaID
}

public enum PhotoOperationError: Error, Equatable, Sendable {
    case invalid([PhotoOperationProblem])
}

extension PhotoEditState {
    /// The state after an operation, folded like the backend's replay
    /// (backend/app/services/projects_photo.py): the operation's fields replace the
    /// current ones; a crop replaces the whole crop. Invalid operations change nothing.
    public func applying(_ operation: PhotoOperation) -> PhotoEditState {
        guard operation.isValid else { return self }
        var next = self
        switch operation {
        case .source(let mediaID):
            next.sourceMediaID = mediaID
        case .adjust(let values):
            for (field, value) in values { next.adjust[field] = value }
        case .crop(let crop):
            next.crop = crop
        case .rotate(let quarterTurns, let angle):
            if let quarterTurns { next.rotation.quarterTurns = quarterTurns }
            if let angle { next.rotation.angle = angle }
        case .flip(let horizontal, let vertical):
            if let horizontal { next.flip.horizontal = horizontal }
            if let vertical { next.flip.vertical = vertical }
        }
        return next
    }
}
