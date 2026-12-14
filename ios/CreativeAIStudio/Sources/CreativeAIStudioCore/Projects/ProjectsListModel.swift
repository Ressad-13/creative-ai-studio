import CreativeAIStudioClient
import Foundation
import Observation

/// Projects list (cursor pagination, creation, trash).
@Observable @MainActor
public final class ProjectsListModel {
    public private(set) var projects: [Project] = []
    public private(set) var nextCursor: String?
    public private(set) var isLoading = false
    public private(set) var hasLoaded = false
    /// The error of the last list request (cleared by a successful one).
    public private(set) var loadError: UserMessage?
    public var message: UserMessage?

    public let pageSize: Int
    private let service: any ProjectsService

    public init(service: any ProjectsService, pageSize: Int = 50) {
        self.service = service
        self.pageSize = pageSize
    }

    public var canLoadMore: Bool { nextCursor != nil && !isLoading }

    /// Loading, empty, error or content (see ContentPhase).
    public var phase: ContentPhase {
        .of(hasLoaded: hasLoaded, isLoading: isLoading, isEmpty: projects.isEmpty, error: loadError)
    }

    /// Reloads the first page (pull to refresh, and the polling used instead of push).
    public func refresh() async {
        await load(cursor: nil)
    }

    public func loadMore() async {
        guard let cursor = nextCursor, !isLoading else { return }
        await load(cursor: cursor)
    }

    @discardableResult
    public func create(name: String, kind: ProjectKind) async -> Project? {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...200).contains(trimmed.count) else {
            message = UserMessage(key: "projects.name_invalid", text: "A project name has 1 to 200 characters.")
            return nil
        }
        do {
            let project = try await service.createProject(name: trimmed, kind: kind)
            projects.insert(project, at: 0)
            return project
        } catch {
            message = UserMessage.from(error)
            return nil
        }
    }

    public func trash(_ project: Project) async {
        do {
            try await service.trashProject(id: project.id, version: project.version)
            projects.removeAll { $0.id == project.id }
        } catch {
            message = UserMessage.from(error)
            if (error as? APIError)?.code == .versionConflict { await refresh() }
        }
    }

    /// Replaces a project after it was changed elsewhere (detail screen).
    public func replace(_ project: Project) {
        if let index = projects.firstIndex(where: { $0.id == project.id }) { projects[index] = project }
    }

    private func load(cursor: String?) async {
        isLoading = true
        defer { isLoading = false }
        do {
            let page = try await service.listProjects(limit: pageSize, cursor: cursor)
            if cursor == nil {
                projects = page.items
            } else {
                let known = Set(projects.map(\.id))
                projects.append(contentsOf: page.items.filter { !known.contains($0.id) })
            }
            nextCursor = page.nextCursor
            hasLoaded = true
            loadError = nil
        } catch {
            let message = UserMessage.from(error)
            self.message = message
            loadError = message
        }
    }
}
