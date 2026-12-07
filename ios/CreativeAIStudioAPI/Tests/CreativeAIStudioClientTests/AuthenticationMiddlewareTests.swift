import CreativeAIStudioAPI
import CreativeAIStudioClient
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

/// Counts calls from concurrent tasks.
actor Counter {
    private(set) var value = 0
    func increment() { value += 1 }
}

@Suite struct AuthenticationMiddlewareTests {
    let refreshed: String

    init() throws {
        refreshed = try #require(try Sample.named("refresh").json()["access_token"] as? String)
    }

    func client(_ transport: MockTransport, _ store: InMemoryTokenStore, expired: Counter? = nil) -> Client {
        APIClientFactory.authenticatedClient(
            configuration: .init(serverURL: testServer), tokens: store, transport: transport,
            onSessionExpired: { await expired?.increment() }
        )
    }

    /// Refresh answers the captured refresh sample; protected operations accept only
    /// the refreshed token.
    func backend(refreshSample: String = "refresh") -> MockTransport {
        let refreshed = refreshed
        return MockTransport { request in
            if request.operationID == "refresh_api_v1_auth_refresh_post" {
                return try Sample.named(refreshSample).response
            }
            if request.authorization == "Bearer \(refreshed)" {
                switch request.operationID {
                case "create_project_api_v1_projects_post": return try Sample.named("project_created").response
                default: return try Sample.named("me").response
                }
            }
            return try Sample.named("me_unauthorized").response
        }
    }

    @Test func protectedOperationsCarryTheBearerToken() async throws {
        let transport = MockTransport(sample: try Sample.named("me"))
        let store = InMemoryTokenStore(tokens("access-1", "refresh-1"))
        _ = try await client(transport, store).getMeApiV1AccountsMeGet()
        #expect(transport.requests.map(\.authorization) == ["Bearer access-1"])
    }

    @Test func publicOperationsGetNoTokenAndNeverRefresh() async throws {
        let transport = MockTransport(sample: try Sample.named("sign_in_invalid_credentials"))
        let store = InMemoryTokenStore(tokens("access-1", "refresh-1"))
        let output = try await client(transport, store)
            .signInApiV1AuthSessionsPost(body: .json(.init(email: "a@example.com", password: "x")))
        #expect(APIError(status: 401, response: try output.unauthorized.body.json).code == .invalidCredentials)
        #expect(transport.requests.map(\.operationID) == ["sign_in_api_v1_auth_sessions_post"])
        #expect(transport.requests[0].authorization == nil)
        #expect(await store.load()?.accessToken == "access-1")
    }

    @Test func a401RefreshesOnceAndRetries() async throws {
        let transport = backend()
        let store = InMemoryTokenStore(tokens("old-access", "old-refresh"))
        let output = try await client(transport, store).getMeApiV1AccountsMeGet()
        _ = try output.ok.body.json
        #expect(transport.requests.map(\.operationID) == [
            "get_me_api_v1_accounts_me_get", "refresh_api_v1_auth_refresh_post", "get_me_api_v1_accounts_me_get",
        ])
        #expect(transport.requests.map(\.authorization) == ["Bearer old-access", nil, "Bearer \(refreshed)"])
        let refreshBody = try #require(transport.requests[1].body)
        let sent = try JSONSerialization.jsonObject(with: refreshBody) as? [String: String]
        #expect(sent == ["refresh_token": "old-refresh"])
        #expect(await store.load()?.accessToken == refreshed)
    }

    @Test func aRefusedRefreshEndsTheSession() async throws {
        let transport = backend(refreshSample: "refresh_reused")
        let store = InMemoryTokenStore(tokens("old-access", "used-refresh"))
        let expired = Counter()
        let output = try await client(transport, store, expired: expired).getMeApiV1AccountsMeGet()
        #expect(APIError(status: 401, response: try output.unauthorized.body.json).code == .unauthorized)
        #expect(transport.requests.count == 2)
        #expect(await store.load() == nil)
        #expect(await expired.value == 1)
    }

    @Test func aSecond401IsReturnedWithoutLooping() async throws {
        let transport = MockTransport { request in
            if request.operationID == "refresh_api_v1_auth_refresh_post" { return try Sample.named("refresh").response }
            return try Sample.named("me_unauthorized").response
        }
        let store = InMemoryTokenStore(tokens("old-access", "old-refresh"))
        let output = try await client(transport, store).getMeApiV1AccountsMeGet()
        _ = try output.unauthorized
        #expect(transport.requests.count == 3)
    }

    @Test func concurrent401sShareOneRefresh() async throws {
        let transport = backend()
        let store = InMemoryTokenStore(tokens("old-access", "old-refresh"))
        let api = client(transport, store)
        try await withThrowingTaskGroup(of: Void.self) { group in
            for _ in 0..<8 {
                group.addTask { _ = try await api.getMeApiV1AccountsMeGet().ok.body.json }
            }
            try await group.waitForAll()
        }
        let refreshes = transport.requests.filter { $0.operationID == "refresh_api_v1_auth_refresh_post" }
        #expect(refreshes.count == 1)
    }

    @Test func aLate401WithAnAlreadyReplacedTokenDoesNotRefreshAgain() async throws {
        let transport = backend()
        let store = InMemoryTokenStore(tokens("old-access", "old-refresh"))
        let refresher = TokenRefresher(store: store, client: plainClient(transport))
        let first = try await refresher.refresh(after: "old-access")
        // A request sent with the old token before the refresh answers 401 afterwards,
        // even if the store was changed in between (e.g. read before the save).
        try await store.save(tokens("old-access", "old-refresh"))
        let second = try await refresher.refresh(after: "old-access")
        #expect(first == second)
        #expect(transport.requests.count == 1)
    }

    @Test func theRetryResendsTheRequestBody() async throws {
        let transport = backend()
        let store = InMemoryTokenStore(tokens("old-access", "old-refresh"))
        let output = try await client(transport, store)
            .createProjectApiV1ProjectsPost(body: .json(.init(name: "Trip", kind: .video)))
        _ = try output.created.body.json
        let posts = transport.requests.filter { $0.operationID == "create_project_api_v1_projects_post" }
        #expect(posts.count == 2)
        #expect(posts[0].body != nil)
        #expect(posts[0].body == posts[1].body)
    }

    @Test func withoutTokensNothingIsRefreshed() async throws {
        let transport = backend()
        let output = try await client(transport, InMemoryTokenStore()).getMeApiV1AccountsMeGet()
        _ = try output.unauthorized
        #expect(transport.requests.map(\.authorization) == [nil])
    }
}

@Suite struct ContractSyncTests {
    @Test func derivedDocumentMatchesTheContract() throws {
        let source = try Data(contentsOf: RepositoryPaths.contract)
        let derived = try JSONSerialization.jsonObject(with: Data(contentsOf: RepositoryPaths.derivedContract))
        let info = try #require((derived as? [String: Any])?["info"] as? [String: Any])
        #expect(
            info["x-source-sha256"] as? String == SHA256Hasher.hex(of: source),
            "contracts/openapi.json changed: run python3 -I ios/CreativeAIStudioAPI/Scripts/derive_openapi.py"
        )
    }

    @Test func publicOperationListMatchesTheContract() throws {
        let document = try #require(
            try JSONSerialization.jsonObject(with: Data(contentsOf: RepositoryPaths.contract)) as? [String: Any]
        )
        let paths = try #require(document["paths"] as? [String: [String: Any]])
        var unsecured: Set<String> = []
        for operations in paths.values {
            for case let operation as [String: Any] in operations.values where operation["security"] == nil {
                if let id = operation["operationId"] as? String { unsecured.insert(id) }
            }
        }
        #expect(AuthenticationMiddleware.publicOperationIDs == unsecured)
    }
}
