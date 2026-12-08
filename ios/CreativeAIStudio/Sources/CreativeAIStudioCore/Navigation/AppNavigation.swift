import CreativeAIStudioClient
import Foundation
import Observation

/// The main sections of the application (a tab bar on iPhone, a sidebar on iPad).
public enum AppTab: String, Codable, CaseIterable, Sendable {
    case projects, media, studios, account
}

/// The studios a project can be opened in.
public enum StudioKind: String, Codable, CaseIterable, Sendable {
    case photo, video, audio

    /// The studios of a project kind (the backend's state endpoints: photo for photo
    /// projects, video for video and mixed, audio for audio and mixed).
    public static func available(for kind: ProjectKind) -> [StudioKind] {
        switch kind {
        case .photo: [.photo]
        case .video: [.video]
        case .audio: [.audio]
        case .mixed: [.video, .audio]
        }
    }
}

/// A screen pushed on a section's navigation stack.
public enum AppRoute: Hashable, Codable, Sendable {
    case project(id: String)
    case studio(projectID: String, kind: StudioKind)
    case generations
}

/// A link that opens the application (custom scheme or universal link).
public enum DeepLink: Equatable, Sendable {
    case tab(AppTab)
    case project(id: String)
    case studio(projectID: String, kind: StudioKind)
    case generations
    /// /account/verify-email?token=... (the link of the verification e-mail).
    case verifyEmail(token: String)
    /// /account/reset-password?token=... (the link of the password reset e-mail).
    case resetPassword(token: String)

    public static let scheme = "creativeaistudio"

    /// Parses `creativeaistudio://projects/{id}[/studio/{photo|video|audio}]`,
    /// `creativeaistudio://studios/generation`, `creativeaistudio://{media|account}`, and the
    /// same paths on https (universal links, including the e-mail links of the backend:
    /// /account/verify-email and /account/reset-password). Nil for anything else.
    public init?(url: URL) {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
            let scheme = components.scheme?.lowercased()
        else { return nil }
        var segments = components.path.split(separator: "/").map(String.init)
        switch scheme {
        case Self.scheme:
            if let host = components.host, !host.isEmpty { segments.insert(host, at: 0) }
        case "https":
            break
        default:
            return nil
        }
        let token = components.queryItems?.first { $0.name == "token" }?.value
        switch segments {
        case ["projects"]: self = .tab(.projects)
        case ["media"]: self = .tab(.media)
        case ["studios"]: self = .tab(.studios)
        case ["account"]: self = .tab(.account)
        case ["studios", "generation"]: self = .generations
        case let s where s.count == 2 && s[0] == "projects" && Self.isID(s[1]):
            self = .project(id: s[1].lowercased())
        case let s where s.count == 4 && s[0] == "projects" && Self.isID(s[1]) && s[2] == "studio":
            guard let kind = StudioKind(rawValue: s[3]) else { return nil }
            self = .studio(projectID: s[1].lowercased(), kind: kind)
        case ["account", "verify-email"]:
            guard let token, Self.isToken(token) else { return nil }
            self = .verifyEmail(token: token)
        case ["account", "reset-password"]:
            guard let token, Self.isToken(token) else { return nil }
            self = .resetPassword(token: token)
        default:
            return nil
        }
    }

    /// The custom-scheme URL of a link (tokens are never put in links built by the app).
    public var url: URL? {
        switch self {
        case .tab(let tab): URL(string: "\(Self.scheme)://\(tab.rawValue)")
        case .project(let id): URL(string: "\(Self.scheme)://projects/\(id)")
        case .studio(let id, let kind): URL(string: "\(Self.scheme)://projects/\(id)/studio/\(kind.rawValue)")
        case .generations: URL(string: "\(Self.scheme)://studios/generation")
        case .verifyEmail, .resetPassword: nil
        }
    }

    private static func isID(_ value: String) -> Bool { UUID(uuidString: value) != nil }
    /// The backend's token fields accept 1 to 256 characters.
    private static func isToken(_ value: String) -> Bool { (1...256).contains(value.count) }
}

/// An account action requested by a link, shown by the Account section.
public enum AccountLinkAction: Equatable, Sendable {
    case verifyEmail(token: String)
    case resetPassword(token: String)
}

/// What is restored at the next launch: the selected section and its stacks.
/// Account links (tokens) are never persisted.
public struct NavigationSnapshot: Codable, Equatable, Sendable {
    public static let currentVersion = 1
    public var version = NavigationSnapshot.currentVersion
    public var selectedTab: AppTab = .projects
    public var projectsPath: [AppRoute] = []
    public var studiosPath: [AppRoute] = []

    public init(selectedTab: AppTab = .projects, projectsPath: [AppRoute] = [], studiosPath: [AppRoute] = []) {
        self.selectedTab = selectedTab
        self.projectsPath = projectsPath
        self.studiosPath = studiosPath
    }
}

/// Where the navigation snapshot is kept (UserDefaults in the app, memory in tests).
public protocol NavigationStateStore: Sendable {
    func load() -> Data?
    func save(_ data: Data)
}

public struct UserDefaultsNavigationStore: NavigationStateStore, @unchecked Sendable {
    private let defaults: UserDefaults
    private let key: String

    public init(defaults: UserDefaults = .standard, key: String = "navigation.snapshot") {
        self.defaults = defaults
        self.key = key
    }

    public func load() -> Data? { defaults.data(forKey: key) }
    public func save(_ data: Data) { defaults.set(data, forKey: key) }
}

/// The navigation state of the application: selected section, one stack per section,
/// deep links and restoration. The SwiftUI views bind to it; the logic lives here.
@Observable @MainActor
public final class NavigationModel {
    public var selectedTab: AppTab = .projects { didSet { persist() } }
    public var projectsPath: [AppRoute] = [] { didSet { persist() } }
    public var studiosPath: [AppRoute] = [] { didSet { persist() } }
    /// Set by an e-mail link; the Account section handles it, then clears it.
    public var accountAction: AccountLinkAction?

    private let store: (any NavigationStateStore)?
    private var restoring = false

    public init(store: (any NavigationStateStore)? = nil) {
        self.store = store
        restore()
    }

    public var snapshot: NavigationSnapshot {
        NavigationSnapshot(selectedTab: selectedTab, projectsPath: projectsPath, studiosPath: studiosPath)
    }

    /// Opens a URL; returns false (and changes nothing) when it is not a link of the app.
    @discardableResult
    public func open(_ url: URL) -> Bool {
        guard let link = DeepLink(url: url) else { return false }
        open(link)
        return true
    }

    public func open(_ link: DeepLink) {
        switch link {
        case .tab(let tab):
            selectedTab = tab
        case .project(let id):
            selectedTab = .projects
            projectsPath = [.project(id: id)]
        case .studio(let id, let kind):
            selectedTab = .projects
            projectsPath = [.project(id: id), .studio(projectID: id, kind: kind)]
        case .generations:
            selectedTab = .studios
            studiosPath = [.generations]
        case .verifyEmail(let token):
            selectedTab = .account
            accountAction = .verifyEmail(token: token)
        case .resetPassword(let token):
            selectedTab = .account
            accountAction = .resetPassword(token: token)
        }
    }

    /// Opens a project's detail from the projects list.
    public func openProject(_ id: String) {
        selectedTab = .projects
        projectsPath = [.project(id: id)]
    }

    /// Opens a studio of a project; refuses a studio the project kind does not have.
    @discardableResult
    public func openStudio(_ kind: StudioKind, for project: Project) -> Bool {
        guard StudioKind.available(for: project.kind).contains(kind) else { return false }
        selectedTab = .projects
        let detail = AppRoute.project(id: project.id)
        projectsPath = [detail, .studio(projectID: project.id, kind: kind)]
        return true
    }

    /// Back to the root of the selected section (tapping its tab again).
    public func popToRoot() {
        switch selectedTab {
        case .projects: projectsPath = []
        case .studios: studiosPath = []
        case .media, .account: break
        }
    }

    /// After sign-out: nothing of the previous account stays on screen or on disk.
    public func reset() {
        restoring = true
        selectedTab = .projects
        projectsPath = []
        studiosPath = []
        accountAction = nil
        restoring = false
        persist()
    }

    /// Drops the routes of a project that no longer exists (trash, 404).
    public func forgetProject(_ id: String) {
        func keep(_ route: AppRoute) -> Bool {
            switch route {
            case .project(let other), .studio(let other, _): other != id
            case .generations: true
            }
        }
        if let index = projectsPath.firstIndex(where: { !keep($0) }) { projectsPath = Array(projectsPath[..<index]) }
        if let index = studiosPath.firstIndex(where: { !keep($0) }) { studiosPath = Array(studiosPath[..<index]) }
    }

    private func restore() {
        guard let data = store?.load(),
            let snapshot = try? JSONDecoder().decode(NavigationSnapshot.self, from: data),
            snapshot.version == NavigationSnapshot.currentVersion
        else { return }  // nothing stored, damaged or older format: start at the root
        restoring = true
        selectedTab = snapshot.selectedTab
        projectsPath = Self.coherent(snapshot.projectsPath)
        studiosPath = snapshot.studiosPath.filter { $0 == .generations }
        restoring = false
    }

    /// A projects stack makes sense only as [project] or [project, studio of that project].
    private static func coherent(_ path: [AppRoute]) -> [AppRoute] {
        guard case .project(let id)? = path.first else { return [] }
        if path.count >= 2, case .studio(let studioProject, _) = path[1], studioProject == id {
            return Array(path.prefix(2))
        }
        return [path[0]]
    }

    private func persist() {
        guard !restoring, let store, let data = try? JSONEncoder().encode(snapshot) else { return }
        store.save(data)
    }
}
