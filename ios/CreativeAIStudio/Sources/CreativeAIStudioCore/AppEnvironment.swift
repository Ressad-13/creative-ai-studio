import CreativeAIStudioClient
import Foundation

/// Builds the services of the application from its settings.
public struct AppEnvironment: Sendable {
    public let configuration: APIConfiguration
    public let tokens: any TokenStore
    public let service: StudioService

    /// - Parameter onSessionExpired: called when the refresh token is refused
    ///   (typically SessionModel.sessionExpired on the main actor).
    public init?(settings: AppSettings, tokens: any TokenStore, onSessionExpired: (@Sendable () async -> Void)? = nil) {
        guard let url = settings.validatedServerURL else { return nil }
        configuration = APIConfiguration(serverURL: url, deviceName: settings.deviceName)
        self.tokens = tokens
        service = StudioService(configuration: configuration, tokens: tokens, onSessionExpired: onSessionExpired)
    }

    /// Token store of the platform: the Keychain on Apple platforms, memory elsewhere.
    public static func defaultTokenStore() -> any TokenStore {
        #if canImport(Security)
        KeychainTokenStore()
        #else
        InMemoryTokenStore()
        #endif
    }
}
