import Foundation

/// A tool of the photo studio's tool panel.
public struct PhotoTool: Identifiable, Equatable, Hashable, Sendable {
    public enum Group: String, CaseIterable, Sendable {
        case light, color, geometry
    }

    /// The control the panel shows for the tool.
    public enum Control: Equatable, Hashable, Sendable {
        /// A slider over an adjust field (its range comes from the field).
        case slider(PhotoEditState.Adjustments.Field)
        case crop
        case rotate
        case flip
    }

    /// Stable identifier, also the localization key suffix ("photo.tool.<id>").
    public let id: String
    /// English default title (a String Catalog is to be added in Xcode).
    public let title: String
    /// SF Symbol name for the Apple UI.
    public let symbol: String
    public let group: Group
    /// The backend operation type the tool writes.
    public let operationType: String
    public let control: Control

    public init(id: String, title: String, symbol: String, group: Group, operationType: String, control: Control) {
        self.id = id
        self.title = title
        self.symbol = symbol
        self.group = group
        self.operationType = operationType
        self.control = control
    }

    public var localizationKey: String { "photo.tool.\(id)" }
}

public enum PhotoToolRegistrationError: Error, Equatable, Sendable {
    case duplicateID(String)
    /// The backend refuses unregistered photo.* types (422 unknown_operation_type): an
    /// advanced tool can only be added once its operation type exists on the server.
    case unsupportedOperationType(String)
}

/// The tools offered by the studio, in panel order. Future tools (masks, healing,
/// curves...) are registered here once the backend validates their operation type;
/// nothing is listed that the backend cannot store.
public struct PhotoToolRegistry: Equatable, Sendable {
    public private(set) var tools: [PhotoTool] = []

    public init() {}

    public init(_ tools: [PhotoTool]) throws {
        for tool in tools { try register(tool) }
    }

    public mutating func register(_ tool: PhotoTool) throws {
        guard !tools.contains(where: { $0.id == tool.id }) else {
            throw PhotoToolRegistrationError.duplicateID(tool.id)
        }
        guard PhotoOperation.registeredTypes.contains(tool.operationType) else {
            throw PhotoToolRegistrationError.unsupportedOperationType(tool.operationType)
        }
        tools.append(tool)
    }

    public func tools(in group: PhotoTool.Group) -> [PhotoTool] {
        tools.filter { $0.group == group }
    }

    public func tool(id: String) -> PhotoTool? {
        tools.first { $0.id == id }
    }

    /// The tools backed by the operations of contract version 1.
    public static let standard: PhotoToolRegistry = {
        typealias Field = PhotoEditState.Adjustments.Field
        func slider(_ field: Field, _ title: String, _ symbol: String, _ group: PhotoTool.Group) -> PhotoTool {
            PhotoTool(
                id: field.rawValue, title: title, symbol: symbol, group: group,
                operationType: "photo.adjust", control: .slider(field)
            )
        }
        let tools = [
            slider(.exposure, "Exposure", "plusminus.circle", .light),
            slider(.contrast, "Contrast", "circle.lefthalf.filled", .light),
            slider(.highlights, "Highlights", "sun.max", .light),
            slider(.shadows, "Shadows", "moon", .light),
            slider(.whites, "Whites", "circle", .light),
            slider(.blacks, "Blacks", "circle.fill", .light),
            slider(.temperature, "Temperature", "thermometer.medium", .color),
            slider(.tint, "Tint", "drop", .color),
            slider(.vibrance, "Vibrance", "sparkles", .color),
            slider(.saturation, "Saturation", "paintpalette", .color),
            PhotoTool(id: "crop", title: "Crop", symbol: "crop", group: .geometry, operationType: "photo.crop", control: .crop),
            PhotoTool(id: "rotate", title: "Rotate", symbol: "rotate.right", group: .geometry, operationType: "photo.rotate", control: .rotate),
            PhotoTool(id: "flip", title: "Flip", symbol: "arrow.left.and.right.righttriangle.left.righttriangle.right", group: .geometry, operationType: "photo.flip", control: .flip),
        ]
        // The list above only uses registered types: registration cannot fail.
        return try! PhotoToolRegistry(tools)
    }()
}
