import Foundation
import OpenAPIRuntime

/// Decodes RFC 3339 dates with or without fractional seconds; encodes with fractional
/// seconds. The backend sends both forms ("2026-12-07T12:36:01.463957Z" for stored
/// timestamps, "2026-12-07T12:51:01Z" for signed URL expiries), which the runtime's
/// default .iso8601 transcoder does not accept together.
public struct RFC3339DateTranscoder: DateTranscoder {
    private static let withFraction = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
    private static let withoutFraction = Date.ISO8601FormatStyle()

    public init() {}

    public func encode(_ date: Date) throws -> String {
        Self.withFraction.format(date)
    }

    public func decode(_ string: String) throws -> Date {
        if let date = try? Self.withFraction.parse(string) { return date }
        if let date = try? Self.withoutFraction.parse(string) { return date }
        throw DecodingError.dataCorrupted(
            .init(codingPath: [], debugDescription: "Expected an RFC 3339 date, got \(string)")
        )
    }
}
