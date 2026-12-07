import Foundation

/// The non-destructive photo edit state of a project, mirroring the backend's PhotoState
/// (GET /api/v1/projects/{id}/photo-state, backend/app/schemas/operations_photo.py,
/// schema_version 1): same fields, ranges and neutral defaults. The original image is
/// never changed; this state describes how to render it.
///
/// Codable with the backend's JSON keys, so a photo-state body decodes directly
/// (fields it does not know are ignored, missing fields take their neutral default).
public struct PhotoEditState: Codable, Equatable, Hashable, Sendable {
    /// The photo state contract version this client understands.
    public static let supportedSchemaVersion = 1

    /// Media of the effective photo.source, or nil. It may have been deleted since.
    public var sourceMediaID: String?
    public var adjust: Adjustments
    public var crop: Crop
    public var rotation: Rotation
    public var flip: Flip

    public init(
        sourceMediaID: String? = nil, adjust: Adjustments = .init(), crop: Crop = .full,
        rotation: Rotation = .init(), flip: Flip = .init()
    ) {
        self.sourceMediaID = sourceMediaID
        self.adjust = adjust
        self.crop = crop
        self.rotation = rotation
        self.flip = flip
    }

    /// No edit at all (the backend's defaults).
    public static let neutral = PhotoEditState()

    /// True when rendering would give the original image back.
    public var isNeutral: Bool {
        adjust.isNeutral && crop.isFull && rotation == Rotation() && flip == Flip()
    }

    enum CodingKeys: String, CodingKey {
        case sourceMediaID = "source_media_id", adjust, crop, rotation, flip
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        sourceMediaID = try c.decodeIfPresent(String.self, forKey: .sourceMediaID)
        adjust = try c.decodeIfPresent(Adjustments.self, forKey: .adjust) ?? .init()
        crop = try c.decodeIfPresent(Crop.self, forKey: .crop) ?? .full
        rotation = try c.decodeIfPresent(Rotation.self, forKey: .rotation) ?? .init()
        flip = try c.decodeIfPresent(Flip.self, forKey: .flip) ?? .init()
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(sourceMediaID, forKey: .sourceMediaID)  // null when absent, like the backend
        try c.encode(adjust, forKey: .adjust)
        try c.encode(crop, forKey: .crop)
        try c.encode(rotation, forKey: .rotation)
        try c.encode(flip, forKey: .flip)
    }

    // MARK: Ranges (backend/app/schemas/operations_photo.py)

    /// Exposure in EV.
    public static let exposureRange: ClosedRange<Double> = -5...5
    /// Every other slider; 0 is neutral.
    public static let sliderRange: ClosedRange<Double> = -100...100
    /// Fine straightening, degrees.
    public static let angleRange: ClosedRange<Double> = -45...45
    /// Clockwise quarter turns.
    public static let quarterTurnsRange: ClosedRange<Int> = 0...3

    // MARK: Parts

    /// photo.adjust values. 0 is neutral for every field.
    public struct Adjustments: Codable, Equatable, Hashable, Sendable {
        /// The adjust fields, in the backend's order (ADJUST_FIELDS); raw values are the JSON keys.
        public enum Field: String, CaseIterable, Codable, Sendable {
            case exposure, contrast, highlights, shadows, whites, blacks, temperature, tint, vibrance, saturation

            public var range: ClosedRange<Double> {
                self == .exposure ? PhotoEditState.exposureRange : PhotoEditState.sliderRange
            }
        }

        public var exposure = 0.0
        public var contrast = 0.0
        public var highlights = 0.0
        public var shadows = 0.0
        public var whites = 0.0
        public var blacks = 0.0
        public var temperature = 0.0
        public var tint = 0.0
        public var vibrance = 0.0
        public var saturation = 0.0

        public init() {}

        public init(_ values: [Field: Double]) {
            for (field, value) in values { self[field] = value }
        }

        public subscript(field: Field) -> Double {
            get {
                switch field {
                case .exposure: exposure
                case .contrast: contrast
                case .highlights: highlights
                case .shadows: shadows
                case .whites: whites
                case .blacks: blacks
                case .temperature: temperature
                case .tint: tint
                case .vibrance: vibrance
                case .saturation: saturation
                }
            }
            set {
                switch field {
                case .exposure: exposure = newValue
                case .contrast: contrast = newValue
                case .highlights: highlights = newValue
                case .shadows: shadows = newValue
                case .whites: whites = newValue
                case .blacks: blacks = newValue
                case .temperature: temperature = newValue
                case .tint: tint = newValue
                case .vibrance: vibrance = newValue
                case .saturation: saturation = newValue
                }
            }
        }

        public var isNeutral: Bool { Field.allCases.allSatisfy { self[$0] == 0 } }

        /// The fields that are not neutral, in the backend's order.
        public var changedFields: [Field] { Field.allCases.filter { self[$0] != 0 } }

        enum CodingKeys: String, CodingKey, CaseIterable {
            case exposure, contrast, highlights, shadows, whites, blacks, temperature, tint, vibrance, saturation
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            for key in CodingKeys.allCases {
                self[Field(rawValue: key.rawValue)!] = try c.decodeIfPresent(Double.self, forKey: key) ?? 0
            }
        }

        public func encode(to encoder: any Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            for key in CodingKeys.allCases {
                try c.encode(self[Field(rawValue: key.rawValue)!], forKey: key)
            }
        }
    }

    /// photo.crop: a rectangle normalized to the source image (0...1, y downwards),
    /// inside the image. The full image (0, 0, 1, 1) means no crop.
    public struct Crop: Codable, Equatable, Hashable, Sendable {
        public var x: Double
        public var y: Double
        public var width: Double
        public var height: Double
        /// "W:H" (integers 1...999) or nil for a free crop.
        public var aspectRatio: String?

        public init(x: Double, y: Double, width: Double, height: Double, aspectRatio: String? = nil) {
            self.x = x
            self.y = y
            self.width = width
            self.height = height
            self.aspectRatio = aspectRatio
        }

        public static let full = Crop(x: 0, y: 0, width: 1, height: 1)

        public var isFull: Bool { x == 0 && y == 0 && width == 1 && height == 1 }

        /// The largest centred crop whose *displayed* aspect is W:H, for a source of the
        /// given pixel size shown with `quarterTurns` (an odd count swaps the axes).
        /// Nil for an invalid ratio or size.
        public static func centered(
            aspectRatio: String, sourceWidth: Int, sourceHeight: Int, quarterTurns: Int = 0
        ) -> Crop? {
            guard PhotoOperation.isValidAspectRatio(aspectRatio), sourceWidth > 0, sourceHeight > 0 else { return nil }
            let parts = aspectRatio.split(separator: ":").compactMap { Double($0) }
            var target = parts[0] / parts[1]
            if quarterTurns % 2 != 0 { target = 1 / target }  // expressed in source axes
            let source = Double(sourceWidth) / Double(sourceHeight)
            let width = target < source ? target / source : 1
            let height = target < source ? 1 : source / target
            return Crop(x: (1 - width) / 2, y: (1 - height) / 2, width: width, height: height, aspectRatio: aspectRatio)
        }

        enum CodingKeys: String, CodingKey {
            case x, y, width, height, aspectRatio = "aspect_ratio"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            x = try c.decodeIfPresent(Double.self, forKey: .x) ?? 0
            y = try c.decodeIfPresent(Double.self, forKey: .y) ?? 0
            width = try c.decodeIfPresent(Double.self, forKey: .width) ?? 1
            height = try c.decodeIfPresent(Double.self, forKey: .height) ?? 1
            aspectRatio = try c.decodeIfPresent(String.self, forKey: .aspectRatio)
        }

        public func encode(to encoder: any Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(x, forKey: .x)
            try c.encode(y, forKey: .y)
            try c.encode(width, forKey: .width)
            try c.encode(height, forKey: .height)
            try c.encode(aspectRatio, forKey: .aspectRatio)  // null for a free crop
        }
    }

    /// photo.rotate: clockwise quarter turns and fine straightening.
    public struct Rotation: Codable, Equatable, Hashable, Sendable {
        public var quarterTurns: Int
        public var angle: Double

        public init(quarterTurns: Int = 0, angle: Double = 0) {
            self.quarterTurns = quarterTurns
            self.angle = angle
        }

        enum CodingKeys: String, CodingKey {
            case quarterTurns = "quarter_turns", angle
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            quarterTurns = try c.decodeIfPresent(Int.self, forKey: .quarterTurns) ?? 0
            angle = try c.decodeIfPresent(Double.self, forKey: .angle) ?? 0
        }
    }

    /// photo.flip.
    public struct Flip: Codable, Equatable, Hashable, Sendable {
        public var horizontal: Bool
        public var vertical: Bool

        public init(horizontal: Bool = false, vertical: Bool = false) {
            self.horizontal = horizontal
            self.vertical = vertical
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            horizontal = try c.decodeIfPresent(Bool.self, forKey: .horizontal) ?? false
            vertical = try c.decodeIfPresent(Bool.self, forKey: .vertical) ?? false
        }

        enum CodingKeys: String, CodingKey { case horizontal, vertical }
    }
}

/// The photo state at a point of the project's history, with the log positions it was
/// computed from (the rest of the backend's PhotoState).
public struct PhotoStateSnapshot: Equatable, Sendable {
    public var projectID: String
    public var schemaVersion: Int
    /// The state is computed from the log up to here; the next edit is based on it.
    public var headSequence: Int
    public var state: PhotoEditState
    /// Sequences of the effective photo operations, in order.
    public var appliedSequences: [Int]
    /// Effective operations that are not registered photo operations (other namespaces...).
    public var ignoredSequences: [Int]

    public init(
        projectID: String, schemaVersion: Int = PhotoEditState.supportedSchemaVersion, headSequence: Int,
        state: PhotoEditState, appliedSequences: [Int] = [], ignoredSequences: [Int] = []
    ) {
        self.projectID = projectID
        self.schemaVersion = schemaVersion
        self.headSequence = headSequence
        self.state = state
        self.appliedSequences = appliedSequences
        self.ignoredSequences = ignoredSequences
    }

    /// Whether the backend has an effective edit left to undo (it answers 409
    /// nothing_to_undo when none remains; every effective operation counts).
    public var hasEffectiveEdits: Bool { !appliedSequences.isEmpty || !ignoredSequences.isEmpty }
}
