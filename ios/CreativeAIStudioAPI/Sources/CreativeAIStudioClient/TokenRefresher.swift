import CreativeAIStudioAPI
import Foundation

/// Refreshes the session at most once at a time.
///
/// Refresh tokens are single-use (POST /api/v1/auth/refresh answers 401
/// invalid_refresh_token for a reused one), so concurrent requests that all receive 401
/// must share one refresh: the first caller starts it, the others wait for its result.
/// A caller whose rejected token is older than the stored one gets the stored token
/// without a new refresh.
public actor TokenRefresher {
    public enum Failure: Error, Equatable {
        /// No refresh token, or the server refused it: the user must sign in again.
        case sessionExpired
    }

    private let store: any TokenStore
    private let client: Client
    private var inFlight: Task<TokenPair, any Error>?
    /// Access tokens already replaced by a refresh, and the pair that replaced them, so a
    /// request that was rejected with an old token never spends the refresh token twice.
    private var replaced: Set<String> = []
    private var latest: TokenPair?

    public init(store: any TokenStore, client: Client) {
        self.store = store
        self.client = client
    }

    /// Returns a fresh token pair after `rejectedAccessToken` was refused with 401.
    public func refresh(after rejectedAccessToken: String?) async throws -> TokenPair {
        if let shared = try await joinExistingRefresh(rejectedAccessToken) { return shared }
        if let current = await store.load(), current.accessToken != rejectedAccessToken {
            return current  // another request already refreshed the session
        }
        // The actor may have run another caller while the store was read.
        if let shared = try await joinExistingRefresh(rejectedAccessToken) { return shared }
        let task = Task { try await self.performRefresh() }
        inFlight = task
        defer { inFlight = nil }
        return try await task.value
    }

    private func joinExistingRefresh(_ rejected: String?) async throws -> TokenPair? {
        if let inFlight { return try await inFlight.value }
        if let rejected, replaced.contains(rejected), let latest { return latest }
        return nil
    }

    private func performRefresh() async throws -> TokenPair {
        guard let current = await store.load() else { throw Failure.sessionExpired }
        let output = try await client.refreshApiV1AuthRefreshPost(
            body: .json(.init(refreshToken: current.refreshToken))
        )
        switch output {
        case .ok(let ok):
            let tokens = TokenPair(try ok.body.json)
            try await store.save(tokens)
            replaced.insert(current.accessToken)
            latest = tokens
            return tokens
        case .unauthorized, .unprocessableContent:
            try? await store.clear()
            throw Failure.sessionExpired
        case .tooManyRequests(let response):
            throw APIError(status: 429, response: try response.body.json)
        case .internalServerError(let response):
            throw APIError(status: 500, response: try response.body.json)
        case .undocumented(let status, let payload):
            throw await APIError(status: status, payload: payload)
        }
    }
}

extension TokenPair {
    /// The token pair of a sign-in, sign-up or refresh response.
    public init(_ response: Components.Schemas.TokenResponse) {
        self.init(
            accessToken: response.accessToken,
            refreshToken: response.refreshToken,
            accessExpiresAt: response.accessExpiresAt,
            refreshExpiresAt: response.refreshExpiresAt
        )
    }
}
