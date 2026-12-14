import Foundation

/// The advanced settings of the photo studio, grouped like the web Photo Studio, over the
/// operations the backend validates today (photo.adjust, contract version 1):
///
/// * White balance: temperature, tint.
/// * Tone and levels: exposure, contrast, then the black and white points and the
///   highlight and shadow ranges (blacks, shadows, highlights, whites).
/// * Color: vibrance, saturation.
///
/// Curves and per-hue adjustments (HSL) have no operation type on the server yet: they are
/// listed as `PhotoAdvancedFeature`s, unavailable until the operation catalog
/// (GET /api/v1/projects/operation-types) advertises their type. The client never sends
/// a type the server does not register (422 unknown_operation_type).
public struct PhotoAdjustmentSection: Identifiable, Equatable, Hashable, Sendable {
    public enum ID: String, CaseIterable, Sendable {
        case whiteBalance = "white_balance"
        case toneLevels = "tone_levels"
        case color
    }

    public let id: ID
    /// English default title; localization key "photo.section.<id>".
    public let title: String
    /// The photo.adjust fields of the section, in display order.
    public let fields: [PhotoEditState.Adjustments.Field]

    public var localizationKey: String { "photo.section.\(id.rawValue)" }

    /// The sections, in panel order. Every adjust field appears exactly once.
    public static let all: [PhotoAdjustmentSection] = [
        .init(id: .whiteBalance, title: "White balance", fields: [.temperature, .tint]),
        .init(
            id: .toneLevels, title: "Tone and levels",
            fields: [.exposure, .contrast, .blacks, .shadows, .highlights, .whites]
        ),
        .init(id: .color, title: "Color", fields: [.vibrance, .saturation]),
    ]

    public static func section(_ id: ID) -> PhotoAdjustmentSection { all.first { $0.id == id }! }

    /// True when every field of the section is neutral in `state`.
    public func isNeutral(in state: PhotoEditState) -> Bool { fields.allSatisfy { state.adjust[$0] == 0 } }

    /// The single photo.adjust that puts the section back to neutral (one history entry,
    /// one undo), or nil when it already is.
    public func resetOperation(from state: PhotoEditState) -> PhotoOperation? {
        let changed = fields.filter { state.adjust[$0] != 0 }
        guard !changed.isEmpty else { return nil }
        return .adjust(Dictionary(uniqueKeysWithValues: changed.map { ($0, 0.0) }))
    }
}

extension PhotoEditState.Adjustments.Field {
    /// English default title; localization key "photo.tool.<raw value>".
    public var title: String {
        switch self {
        case .exposure: "Exposure"
        case .contrast: "Contrast"
        case .highlights: "Highlights"
        case .shadows: "Shadows"
        case .whites: "Whites"
        case .blacks: "Blacks"
        case .temperature: "Temperature"
        case .tint: "Tint"
        case .vibrance: "Vibrance"
        case .saturation: "Saturation"
        }
    }

    /// The step of a slider and of the VoiceOver adjustable action (increment/decrement).
    public var step: Double { self == .exposure ? 0.1 : 1 }

    /// The value as the panel and VoiceOver read it: "+0.7 EV", "-12", "0".
    public func formatted(_ value: Double) -> String {
        if self == .exposure {
            let text = String(format: "%.1f", locale: Locale(identifier: "en_US_POSIX"), abs(value))
            return value == 0 ? "0 EV" : "\(value > 0 ? "+" : "-")\(text) EV"
        }
        let rounded = Int(value.rounded())
        return rounded > 0 ? "+\(rounded)" : "\(rounded)"
    }

    /// A value moved by `steps` steps, kept in range and rounded to the step (VoiceOver
    /// increment and decrement, hardware keyboard arrows).
    public func stepped(_ value: Double, by steps: Int) -> Double {
        let next = ((value + Double(steps) * step) / step).rounded() * step
        return min(range.upperBound, max(range.lowerBound, next))
    }
}

/// Advanced photo features without a backend operation type yet. Each is offered only when
/// the server's operation catalog lists its type; otherwise the panel says it is not
/// available on this server (no local-only edit that would be lost or diverge from the web).
public enum PhotoAdvancedFeature: String, CaseIterable, Sendable {
    case curves
    case hsl

    /// The operation type the feature would write.
    public var operationType: String {
        switch self {
        case .curves: "photo.curves"
        case .hsl: "photo.hsl"
        }
    }

    public var title: String {
        switch self {
        case .curves: "Curves"
        case .hsl: "Hue, saturation, luminance"
        }
    }

    public var localizationKey: String { "photo.feature.\(rawValue)" }
}

/// What the connected server can store for the photo studio, from its operation catalog.
public struct PhotoCapabilities: Equatable, Sendable {
    /// The photo.* types the server registers.
    public let registeredTypes: Set<String>
    /// False until the catalog is read (the panel then shows only the contract v1 tools,
    /// which every server of this API version registers).
    public let isKnown: Bool

    public init(registeredTypes: Set<String>) {
        self.registeredTypes = registeredTypes.filter { $0.hasPrefix("photo.") }
        isKnown = true
    }

    private init() {
        registeredTypes = PhotoOperation.registeredTypes
        isKnown = false
    }

    /// Before the catalog is read.
    public static let unknown = PhotoCapabilities()

    /// From the types of GET /api/v1/projects/operation-types.
    public init(catalogTypes: [String]) { self.init(registeredTypes: Set(catalogTypes)) }

    public func isAvailable(_ feature: PhotoAdvancedFeature) -> Bool {
        // The server must register the type AND this app must know its parameters: a type
        // added on the server later still needs an app update to be edited correctly.
        registeredTypes.contains(feature.operationType) && PhotoOperation.registeredTypes.contains(feature.operationType)
    }

    /// Why a feature is not offered, for the panel and VoiceOver.
    public func unavailableMessage(_ feature: PhotoAdvancedFeature) -> UserMessage? {
        guard !isAvailable(feature) else { return nil }
        if registeredTypes.contains(feature.operationType) {
            return UserMessage(
                key: "photo.feature_needs_update",
                text: "\(feature.title) is available on the server. Update the app to use it."
            )
        }
        return UserMessage(
            key: "photo.feature_not_available",
            text: "\(feature.title) is not available on this server yet."
        )
    }

    /// The contract v1 types the server does not register (an older or misconfigured
    /// server): the matching tools are disabled rather than refused on commit.
    public var missingStandardTypes: Set<String> {
        isKnown ? PhotoOperation.registeredTypes.subtracting(registeredTypes) : []
    }
}
