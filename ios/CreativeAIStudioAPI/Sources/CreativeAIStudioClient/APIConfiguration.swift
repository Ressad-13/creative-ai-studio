import CreativeAIStudioAPI
import Foundation
import OpenAPIRuntime
import OpenAPIURLSession

#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Settings of the API client: server address and the name sent as author_device.
public struct APIConfiguration: Sendable, Equatable {
    /// Base URL of the backend, e.g. https://api.example.org (no trailing /api/v1:
    /// the generated paths already start with /api/v1).
    public var serverURL: URL
    /// Human-readable device name sent as author_device with project operations.
    public var deviceName: String?

    public init(serverURL: URL, deviceName: String? = nil) {
        self.serverURL = serverURL
        self.deviceName = deviceName
    }

    /// Date transcoder used by every client (the backend sends RFC 3339 dates with
    /// and without fractional seconds).
    public static let openAPIConfiguration = Configuration(dateTranscoder: RFC3339DateTranscoder())
}

/// Builds the generated clients wired with the shared transport and middlewares.
public enum APIClientFactory {
    /// A client for the public operations (sign-in, refresh, sign-up...), without
    /// the authentication middleware.
    public static func publicClient(
        configuration: APIConfiguration,
        transport: any ClientTransport = URLSessionTransport()
    ) -> Client {
        Client(
            serverURL: configuration.serverURL,
            configuration: APIConfiguration.openAPIConfiguration,
            transport: transport
        )
    }

    /// A client that adds the bearer access token and refreshes it once on 401.
    public static func authenticatedClient(
        configuration: APIConfiguration,
        tokens: any TokenStore,
        transport: any ClientTransport = URLSessionTransport(),
        onSessionExpired: (@Sendable () async -> Void)? = nil
    ) -> Client {
        let refresher = TokenRefresher(
            store: tokens,
            client: publicClient(configuration: configuration, transport: transport)
        )
        let middleware = AuthenticationMiddleware(
            tokens: tokens,
            refresher: refresher,
            onSessionExpired: onSessionExpired
        )
        return Client(
            serverURL: configuration.serverURL,
            configuration: APIConfiguration.openAPIConfiguration,
            transport: transport,
            middlewares: [middleware]
        )
    }
}
