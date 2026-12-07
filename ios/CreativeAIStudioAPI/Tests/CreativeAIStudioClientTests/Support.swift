import CreativeAIStudioAPI
import CreativeAIStudioClient
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

/// Paths of the repository, from this file (…/ios/CreativeAIStudioAPI/Tests/<target>/).
enum RepositoryPaths {
    static let package = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    static let root = package.deletingLastPathComponent().deletingLastPathComponent()
    static let contract = root.appendingPathComponent("contracts/openapi.json")
    static let derivedContract = package.appendingPathComponent("Sources/CreativeAIStudioAPI/openapi.json")
}

/// A response captured from the real backend by Scripts/capture_samples.py.
struct Sample {
    let name: String
    let status: Int
    let body: Data

    static func named(_ name: String) throws -> Sample {
        let directory = try #require(Bundle.module.url(forResource: "Samples", withExtension: nil))
        let manifest = try JSONDecoder().decode(
            [Entry].self, from: Data(contentsOf: directory.appendingPathComponent("manifest.json"))
        )
        let entry = try #require(manifest.first { $0.name == name }, "no sample \(name)")
        return Sample(
            name: name, status: entry.status,
            body: try Data(contentsOf: directory.appendingPathComponent("\(name).json"))
        )
    }

    static func all() throws -> [Entry] {
        let directory = try #require(Bundle.module.url(forResource: "Samples", withExtension: nil))
        return try JSONDecoder().decode(
            [Entry].self, from: Data(contentsOf: directory.appendingPathComponent("manifest.json"))
        )
    }

    struct Entry: Decodable {
        let name: String
        let method: String
        let path: String
        let status: Int
    }

    var response: (HTTPResponse, HTTPBody?) {
        var fields = HTTPFields()
        fields[.contentType] = "application/json"
        return (HTTPResponse(status: .init(code: status), headerFields: fields), HTTPBody(body))
    }

    /// A JSON value of the sample body, e.g. sample["account"]["email"].
    func json() throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: body) as? [String: Any])
    }
}

/// A recorded request.
struct RecordedRequest: Sendable {
    let request: HTTPRequest
    let body: Data?
    let operationID: String

    var authorization: String? { request.headerFields[.authorization] }
}

/// A transport that answers with a handler and records every request.
final class MockTransport: ClientTransport, @unchecked Sendable {
    typealias Handler = @Sendable (RecordedRequest) async throws -> (HTTPResponse, HTTPBody?)

    private let lock = NSLock()
    private var recorded: [RecordedRequest] = []
    private let handler: Handler

    init(_ handler: @escaping Handler) { self.handler = handler }

    /// Answers every request with the same sample.
    convenience init(sample: Sample) { self.init { _ in sample.response } }

    var requests: [RecordedRequest] { lock.withLock { recorded } }

    func send(
        _ request: HTTPRequest, body: HTTPBody?, baseURL: URL, operationID: String
    ) async throws -> (HTTPResponse, HTTPBody?) {
        var data: Data?
        if let body { data = try await Data(collecting: body, upTo: .max) }
        let entry = RecordedRequest(request: request, body: data, operationID: operationID)
        lock.withLock { recorded.append(entry) }
        return try await handler(entry)
    }
}

/// A JSON response built in a test (for cases the samples do not cover).
func jsonResponse(_ status: Int, _ json: String) -> (HTTPResponse, HTTPBody?) {
    var fields = HTTPFields()
    fields[.contentType] = "application/json"
    return (HTTPResponse(status: .init(code: status), headerFields: fields), HTTPBody(json))
}

let testServer = URL(string: "http://127.0.0.1:8000")!

func plainClient(_ transport: any ClientTransport) -> Client {
    APIClientFactory.publicClient(configuration: .init(serverURL: testServer), transport: transport)
}

func tokens(_ access: String, _ refresh: String) -> TokenPair {
    TokenPair(
        accessToken: access, refreshToken: refresh,
        accessExpiresAt: Date(timeIntervalSince1970: 1_800_000_000),
        refreshExpiresAt: Date(timeIntervalSince1970: 1_900_000_000)
    )
}
