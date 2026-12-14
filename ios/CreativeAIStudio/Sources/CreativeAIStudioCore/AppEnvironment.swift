import CreativeAIStudioAPI
import CreativeAIStudioClient
import Foundation

/// Builds the services of the application from its settings.
public struct AppEnvironment: Sendable {
    public let configuration: APIConfiguration
    public let tokens: any TokenStore
    public let service: StudioService
    /// The project operation log (history panel), on the same authenticated client.
    public let history: APIOperationHistory
    /// Studio edits waiting for the server (Application Support/outbox.json), shared by
    /// every studio of the app.
    public let outbox: OperationOutbox

    /// - Parameter onSessionExpired: called when the refresh token is refused
    ///   (typically SessionModel.sessionExpired on the main actor).
    public init?(settings: AppSettings, tokens: any TokenStore, onSessionExpired: (@Sendable () async -> Void)? = nil) {
        guard let url = settings.validatedServerURL else { return nil }
        configuration = APIConfiguration(serverURL: url, deviceName: settings.deviceName)
        self.tokens = tokens
        // One authenticated client for every service, so that a 401 triggers a single
        // token refresh (refresh tokens rotate: two refreshers would sign the user out).
        let client = APIClientFactory.authenticatedClient(
            configuration: configuration, tokens: tokens, onSessionExpired: onSessionExpired
        )
        service = StudioService(
            client: client, publicClient: APIClientFactory.publicClient(configuration: configuration), tokens: tokens
        )
        history = APIOperationHistory(client: client)
        outbox = OperationOutbox(store: FileOutboxStore(file: Self.outboxFile()), operations: service)
    }

    /// Application Support/outbox.json (kept across launches, not purged by the system).
    public static func outboxFile() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent("outbox.json")
    }

    /// Exported files before they are shared (tmp: the system cleans it).
    public static func exportsDirectory() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("Exports", isDirectory: true)
    }

    /// Sends every studio edit kept on the device (at launch and when the network returns).
    public func synchronizeOutbox() async -> [OutboxSyncResult] {
        var results: [OutboxSyncResult] = []
        for projectID in await outbox.projectIDs { results.append(await outbox.synchronize(projectID: projectID)) }
        return results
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
