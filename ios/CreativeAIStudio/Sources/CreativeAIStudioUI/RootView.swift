#if canImport(SwiftUI)
import CreativeAIStudioClient
import CreativeAIStudioCore
import SwiftUI

/// Root of the application: settings first (server address), then sign-in, then the
/// sections (Projects, Media, Studios, Account). Navigation state, deep links and
/// restoration live in NavigationModel (Core, tested on Linux).
public struct RootView: View {
    @State private var settings: SettingsModel
    @State private var session: SessionModel?
    @State private var environment: AppEnvironment?
    @State private var navigation = NavigationModel(store: UserDefaultsNavigationStore())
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
                    AccountsView(session: session, recovery: AccountRecoveryModel(service: environment.service), navigation: navigation)
                case .signedIn:
                    MainSections(environment: environment, session: session, settings: settings, navigation: navigation)
                }
            } else {
                NavigationStack { SettingsForm(model: settings, onSaved: connect) }
            }
        }
        .tint(StudioTheme.accent)
        .onAppear(perform: connect)
        .onOpenURL { navigation.open($0) }
        .onChange(of: session?.state) { _, state in if state == .signedOut { navigation.reset() } }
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

/// The four sections: a tab bar on iPhone; TabView adapts to a sidebar on iPad (iOS 18).
struct MainSections: View {
    let environment: AppEnvironment
    let session: SessionModel
    let settings: SettingsModel
    @Bindable var navigation: NavigationModel

    var body: some View {
        TabView(selection: $navigation.selectedTab) {
            ProjectsListView(
                model: ProjectsListModel(service: environment.service), environment: environment, navigation: navigation
            )
            .tabItem { Label("Projects", systemImage: "square.stack") }
            .tag(AppTab.projects)
            MediaLibraryView(model: MediaLibraryView.makeModel(service: environment.service))
                .tabItem { Label("Media", systemImage: "photo.on.rectangle") }
                .tag(AppTab.media)
            StudiosView(environment: environment, navigation: navigation)
                .tabItem { Label("Studios", systemImage: "wand.and.stars") }
                .tag(AppTab.studios)
            AccountSectionView(
                settings: settings, session: session, recovery: AccountRecoveryModel(service: environment.service),
                navigation: navigation
            )
            .tabItem { Label("Account", systemImage: "person.crop.circle") }
            .tag(AppTab.account)
        }
        // Studio edits kept offline in an earlier session are sent at launch (each studio
        // also sends its own when it opens or the app returns to the foreground).
        .task { _ = await environment.synchronizeOutbox() }
    }
}

/// Studios section: generation, and the way to a project's studios.
struct StudiosView: View {
    let environment: AppEnvironment
    @Bindable var navigation: NavigationModel

    var body: some View {
        NavigationStack(path: $navigation.studiosPath) {
            List {
                NavigationLink(value: AppRoute.generations) {
                    Label("Generation", systemImage: "sparkles").frame(minHeight: 44)
                }
                Section("Photo, video and audio") {
                    Button("Open a project") { navigation.selectedTab = .projects }
                        .frame(minHeight: 44)
                }
            }
            .navigationTitle("Studios")
            .navigationDestination(for: AppRoute.self) { route in
                if route == .generations { GenerationView(model: GenerationModel(service: environment.service)) }
            }
        }
    }
}
#endif
