import CreativeAIStudioClient
import Foundation
import Observation

/// One project: rename with optimistic concurrency (If-Match: version).
@Observable @MainActor
public final class ProjectDetailModel {
    public private(set) var project: Project
    public private(set) var isSaving = false
    public var message: UserMessage?

    private let service: any ProjectsService

    public init(project: Project, service: any ProjectsService) {
        self.project = project
        self.service = service
    }

    public func reload() async {
        do {
            project = try await service.project(id: project.id)
        } catch {
            message = UserMessage.from(error)
        }
    }

    /// Renames the project. When another device changed it first (409 version_conflict),
    /// the project is reloaded and the user is told; the rename is not retried blindly.
    @discardableResult
    public func rename(to name: String) async -> Bool {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...200).contains(trimmed.count), trimmed != project.name else { return false }
        isSaving = true
        defer { isSaving = false }
        do {
            project = try await service.renameProject(id: project.id, name: trimmed, version: project.version)
            return true
        } catch {
            message = UserMessage.from(error)
            if (error as? APIError)?.code == .versionConflict { await reload() }
            return false
        }
    }
}
