import Foundation

/// The tokens of a signed-in session (opaque bearer tokens, API_CONTRACTS.md section 5).
public struct TokenPair: Codable, Sendable, Equatable {
    public var accessToken: String
    public var refreshToken: String
    public var accessExpiresAt: Date
    public var refreshExpiresAt: Date

    public init(accessToken: String, refreshToken: String, accessExpiresAt: Date, refreshExpiresAt: Date) {
        self.accessToken = accessToken
        self.refreshToken = refreshToken
        self.accessExpiresAt = accessExpiresAt
        self.refreshExpiresAt = refreshExpiresAt
    }
}

/// Where the session tokens are kept. The iOS application uses the Keychain
/// (KeychainTokenStore in the app package); tests use InMemoryTokenStore.
public protocol TokenStore: Sendable {
    func load() async -> TokenPair?
    func save(_ tokens: TokenPair) async throws
    func clear() async throws
}

/// A token store kept in memory only (tests, previews).
public actor InMemoryTokenStore: TokenStore {
    private var tokens: TokenPair?

    public init(_ tokens: TokenPair? = nil) { self.tokens = tokens }

    public func load() -> TokenPair? { tokens }
    public func save(_ tokens: TokenPair) { self.tokens = tokens }
    public func clear() { tokens = nil }
}
