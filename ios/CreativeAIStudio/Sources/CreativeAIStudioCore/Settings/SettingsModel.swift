import Foundation
import Observation

/// Application settings kept on the device (not secrets: tokens live in the Keychain).
public struct AppSettings: Codable, Equatable, Sendable {
    /// Backend address, e.g. https://studio.example.org or http://192.168.1.20:8000 in
    /// development. No default server is built in: the owner chooses it.
    public var serverURL: String
    /// Sent as author_device with project operations.
    public var deviceName: String
    /// Interval of the foreground refresh that replaces push notifications (seconds).
    public var refreshIntervalSeconds: Int

    public init(serverURL: String = "", deviceName: String = "iPhone", refreshIntervalSeconds: Int = 60) {
        self.serverURL = serverURL
        self.deviceName = deviceName
        self.refreshIntervalSeconds = refreshIntervalSeconds
    }

    /// The server URL when it is a valid http(s) address without query or fragment.
    /// Plain http is accepted only for local development addresses.
    public var validatedServerURL: URL? {
        let text = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let components = URLComponents(string: text), let host = components.host, !host.isEmpty,
            components.query == nil, components.fragment == nil, let scheme = components.scheme?.lowercased()
        else { return nil }
        switch scheme {
        case "https": break
        case "http" where Self.isLocal(host): break
        default: return nil
        }
        return components.url
    }

    static func isLocal(_ host: String) -> Bool {
        host == "localhost" || host == "127.0.0.1" || host.hasSuffix(".local") || host.hasPrefix("192.168.")
            || host.hasPrefix("10.")
    }
}

/// Where settings are stored (UserDefaults on iOS, memory in tests).
public protocol SettingsStore: Sendable {
    func load() -> AppSettings?
    func save(_ settings: AppSettings)
}

public final class UserDefaultsSettingsStore: SettingsStore, @unchecked Sendable {
    private let defaults: UserDefaults
    private let key = "app.settings.v1"

    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    public func load() -> AppSettings? {
        defaults.data(forKey: key).flatMap { try? JSONDecoder().decode(AppSettings.self, from: $0) }
    }

    public func save(_ settings: AppSettings) {
        defaults.set(try? JSONEncoder().encode(settings), forKey: key)
    }
}

@Observable @MainActor
public final class SettingsModel {
    public var settings: AppSettings
    public private(set) var message: UserMessage?
    private let store: any SettingsStore

    public init(store: any SettingsStore) {
        self.store = store
        self.settings = store.load() ?? AppSettings()
    }

    /// Saves the settings when the server address is valid.
    @discardableResult
    public func save() -> Bool {
        guard settings.validatedServerURL != nil else {
            message = UserMessage(
                key: "settings.server_invalid",
                text: "Enter an https:// address (http:// only for a local development server)."
            )
            return false
        }
        settings.deviceName = String(settings.deviceName.prefix(100))  // author_device limit
        settings.refreshIntervalSeconds = min(max(settings.refreshIntervalSeconds, 15), 3600)
        store.save(settings)
        message = nil
        return true
    }
}
