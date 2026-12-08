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

    /// The photo studio's backend (operation log and photo state of the API).
    public var photoEditing: StudioPhotoEditingService { StudioPhotoEditingService(operations: service) }

    /// The video studio's backend (operation log and video timeline state of the API).
    public var videoEditing: APIOperationLog<VideoEditState> { .video(operations: service, states: service) }
    /// The audio studio's backend (operation log and audio state of the API).
    public var audioEditing: APIOperationLog<AudioEditState> { .audio(operations: service, states: service) }

    /// Downloaded originals (Caches: the system may purge them; the server keeps the original).
    public static func originalsCache() -> DirectoryMediaCache {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return DirectoryMediaCache(directory: base.appendingPathComponent("Originals", isDirectory: true))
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
