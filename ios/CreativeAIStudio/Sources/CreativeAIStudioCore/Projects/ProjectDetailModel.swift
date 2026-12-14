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

    /// A rename refused because another device changed the project first.
    public struct RenameConflict: Equatable, Sendable {
        /// The name this device tried to save.
        public var attemptedName: String
        /// The project as the server has it now (its name may differ).
        public var serverName: String

        public init(attemptedName: String, serverName: String) {
            self.attemptedName = attemptedName
            self.serverName = serverName
        }
    }

    /// Set after a 409 version_conflict on rename, until `resolveConflict` is called.
    public private(set) var conflict: RenameConflict?

    /// Renames the project. When another device changed it first (409 version_conflict),
    /// the project is reloaded and `conflict` lets the user choose; the rename is not
    /// retried blindly.
    @discardableResult
    public func rename(to name: String) async -> Bool {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...200).contains(trimmed.count), trimmed != project.name else { return false }
        isSaving = true
        defer { isSaving = false }
        do {
            project = try await service.renameProject(id: project.id, name: trimmed, version: project.version)
            conflict = nil
            return true
        } catch {
            message = UserMessage.from(error)
            if (error as? APIError)?.code == .versionConflict {
                await reload()
                conflict = RenameConflict(attemptedName: trimmed, serverName: project.name)
            }
            return false
        }
    }

    /// After a conflict: keep this device's name (saved on the reloaded version) or the
    /// server's (nothing is sent).
    @discardableResult
    public func resolveConflict(keepMine: Bool) async -> Bool {
        guard let conflict else { return false }
        self.conflict = nil
        message = nil
        guard keepMine else { return true }
        return await rename(to: conflict.attemptedName)
    }
}
