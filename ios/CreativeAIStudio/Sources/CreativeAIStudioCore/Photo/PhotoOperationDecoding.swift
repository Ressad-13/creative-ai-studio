import Foundation

extension PhotoOperation {
    /// Reads a photo operation as the log stores it (type + parameters object, e.g. an item
    /// of GET /api/v1/projects/{id}/operations or an entry of the offline outbox).
    ///
    /// Returns nil for any other type and for parameters the backend would refuse (unknown
    /// keys, wrong JSON types, out-of-range values): the history then shows the entry as
    /// "not a photo edit" instead of guessing.
    public init?(type: String, parametersJSON data: Data) {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        let keys = Set(object.keys)
        let decoder = JSONDecoder()
        let operation: PhotoOperation
        switch type {
        case "photo.source":
            guard keys.isSubset(of: ["media_id"]), let p = try? decoder.decode(Source.self, from: data) else { return nil }
            operation = .source(mediaID: p.media_id)
        case "photo.adjust":
            let fields = PhotoEditState.Adjustments.Field.allCases
            guard keys.isSubset(of: Set(fields.map(\.rawValue))),
                let p = try? decoder.decode([String: Double].self, from: data)
            else { return nil }
            var values: [PhotoEditState.Adjustments.Field: Double] = [:]
            for field in fields { if let value = p[field.rawValue] { values[field] = value } }
            operation = .adjust(values)
        case "photo.crop":
            guard keys.isSubset(of: ["x", "y", "width", "height", "aspect_ratio"]),
                let p = try? decoder.decode(Crop.self, from: data)
            else { return nil }
            operation = .crop(.init(x: p.x, y: p.y, width: p.width, height: p.height, aspectRatio: p.aspect_ratio))
        case "photo.rotate":
            guard keys.isSubset(of: ["quarter_turns", "angle"]), let p = try? decoder.decode(Rotate.self, from: data) else {
                return nil
            }
            operation = .rotate(quarterTurns: p.quarter_turns, angle: p.angle)
        case "photo.flip":
            guard keys.isSubset(of: ["horizontal", "vertical"]), let p = try? decoder.decode(Flip.self, from: data) else {
                return nil
            }
            operation = .flip(horizontal: p.horizontal, vertical: p.vertical)
        default:
            return nil
        }
        guard operation.isValid else { return nil }
        self = operation
    }

    // Wire shapes (JSONDecoder refuses a boolean for a number and a number for a boolean,
    // like the backend's strict validation).
    private struct Source: Decodable { let media_id: String }
    private struct Crop: Decodable {
        let x: Double, y: Double, width: Double, height: Double
        let aspect_ratio: String?
    }
    private struct Rotate: Decodable {
        let quarter_turns: Int?
        let angle: Double?
    }
    private struct Flip: Decodable {
        let horizontal: Bool?
        let vertical: Bool?
    }
}
