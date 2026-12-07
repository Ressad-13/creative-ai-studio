#if canImport(SwiftUI)
import CreativeAIStudioClient
import CreativeAIStudioCore
import SwiftUI

/// Root of the application: settings first (server address), then sign-in, then tabs.
public struct RootView: View {
    @State private var settings: SettingsModel
    @State private var session: SessionModel?
    @State private var environment: AppEnvironment?
    private let tokens: any TokenStore

    public init(settingsStore: any SettingsStore = UserDefaultsSettingsStore(), tokens: any TokenStore = AppEnvironment.defaultTokenStore()) {
        _settings = State(initialValue: SettingsModel(store: settingsStore))
        self.tokens = tokens
    }

    public var body: some View {
        Group {
            if let environment, let session {
                switch session.state {
                case .unknown:
                    ProgressView().task { await session.restore() }
                case .signedOut:
                    AccountsView(session: session)
                case .signedIn:
                    MainTabs(environment: environment, session: session, settings: settings)
                }
            } else {
                NavigationStack { SettingsForm(model: settings, onSaved: connect) }
            }
        }
        .tint(StudioTheme.accent)
        .onAppear(perform: connect)
    }

    private func connect() {
        let box = SessionBox()
        guard let environment = AppEnvironment(
            settings: settings.settings, tokens: tokens,
            onSessionExpired: { await MainActor.run { box.session?.sessionExpired() } }
        ) else { return }
        let newSession = SessionModel(accounts: environment.service, tokens: tokens)
        box.session = newSession
        self.environment = environment
        session = newSession
    }
}

/// Lets the middleware's callback reach the session created after it.
@MainActor
final class SessionBox: Sendable {
    weak var session: SessionModel?
}

struct MainTabs: View {
    let environment: AppEnvironment
    let session: SessionModel
    let settings: SettingsModel

    var body: some View {
        TabView {
            ProjectsListView(model: ProjectsListModel(service: environment.service), service: environment.service)
                .tabItem { Label("Projects", systemImage: "square.stack") }
            MediaLibraryView(model: MediaLibraryView.makeModel(service: environment.service))
                .tabItem { Label("Library", systemImage: "photo.on.rectangle") }
            SettingsView(settings: settings, session: session)
                .tabItem { Label("Settings", systemImage: "gearshape") }
        }
    }
}
#endif
