#if canImport(SwiftUI)
import CreativeAIStudioClient
import CreativeAIStudioCore
import SwiftUI

/// Projects list with pagination, creation and pull to refresh; its stack (project,
/// studio) is NavigationModel.projectsPath, so deep links and restoration open it.
struct ProjectsListView: View {
    @State var model: ProjectsListModel
    let environment: AppEnvironment
    @Bindable var navigation: NavigationModel
    @State private var newName = ""
    @State private var newKind: ProjectKind = .photo
    @State private var showingNew = false

    var body: some View {
        NavigationStack(path: $navigation.projectsPath) {
            List {
                MessageBanner(message: model.message) { model.message = nil }
                ForEach(model.projects, id: \.id) { project in
                    NavigationLink(value: AppRoute.project(id: project.id)) {
                        VStack(alignment: .leading) {
                            Text(project.name).font(.headline)
                            Text(project.kind.rawValue.capitalized).font(.subheadline).foregroundStyle(.secondary)
                        }
                        .frame(minHeight: 44)
                    }
                    .swipeActions {
                        Button("Move to trash", systemImage: "trash", role: .destructive) {
                            Task {
                                await model.trash(project)
                                navigation.forgetProject(project.id)
                            }
                        }
                    }
                }
                if model.canLoadMore {
                    ProgressView().task { await model.loadMore() }
                }
            }
            .overlay {
                switch model.phase {
                case .loading:
                    ProgressView("Loading projects")
                case .empty:
                    ContentUnavailableView {
                        Label("No projects yet", systemImage: "square.stack")
                    } actions: {
                        Button("New project") { showingNew = true }.frame(minHeight: 44)
                    }
                case .failed(let message):
                    ContentUnavailableView {
                        Label("Projects unavailable", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(message.text)
                    } actions: {
                        Button("Try again") { Task { await model.refresh() } }.frame(minHeight: 44)
                    }
                case .idle, .loaded:
                    EmptyView()
                }
            }
            .navigationTitle("Projects")
            .navigationDestination(for: AppRoute.self) { route in
                ProjectRouteView(route: route, environment: environment, navigation: navigation) { model.replace($0) }
            }
            .toolbar {
                Button("New project", systemImage: "plus") { showingNew = true }
            }
            .refreshable { await model.refresh() }
            .task { if !model.hasLoaded { await model.refresh() } }
            .sheet(isPresented: $showingNew) {
                NavigationStack {
                    Form {
                        TextField("Name", text: $newName)
                        Picker("Kind", selection: $newKind) {
                            ForEach(ProjectKind.allCases, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
                        }
                    }
                    .navigationTitle("New project")
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { showingNew = false } }
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Create") {
                                Task {
                                    if await model.create(name: newName, kind: newKind) != nil {
                                        newName = ""
                                        showingNew = false
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/// A route of the projects stack: loads the project (deep links may name one that is
/// not in the loaded page), then shows its detail or one of its studios.
struct ProjectRouteView: View {
    let route: AppRoute
    let environment: AppEnvironment
    let navigation: NavigationModel
    let onChange: (Project) -> Void
    @State private var project: Project?
    @State private var message: UserMessage?

    var body: some View {
        Group {
            if let project {
                switch route {
                case .project:
                    ProjectDetailView(model: ProjectDetailModel(project: project, service: environment.service), navigation: navigation, onChange: onChange)
                case .studio(_, let kind):
                    StudioView(kind: kind, project: project, environment: environment)
                case .generations:
                    EmptyView()
                }
            } else if let message {
                ContentUnavailableView(message.text, systemImage: "exclamationmark.triangle")
            } else {
                ProgressView()
            }
        }
        .task(id: route) { await load() }
    }

    private func load() async {
        let id: String
        switch route {
        case .project(let projectID), .studio(let projectID, _): id = projectID
        case .generations: return
        }
        do {
            project = try await environment.service.project(id: id)
        } catch {
            message = UserMessage.from(error)
            if (error as? APIError)?.status == 404 { navigation.forgetProject(id) }
        }
    }
}

/// The studio of a kind for a project.
struct StudioView: View {
    let kind: StudioKind
    let project: Project
    let environment: AppEnvironment

    var body: some View {
        switch kind {
        case .photo:
            #if canImport(CoreImage)
            PhotoStudioScreen(
                editor: PhotoEditorModel(
                    projectID: project.id, service: environment.photoEditing,
                    authorDevice: environment.configuration.deviceName, outbox: environment.outbox
                ),
                loader: PhotoSourceLoader(service: environment.service, decoder: CoreImagePhotoDecoder(), cache: AppEnvironment.originalsCache()),
                project: project, environment: environment
            )
            #else
            ContentUnavailableView("Photo studio unavailable", systemImage: "photo")
            #endif
        case .video:
            VideoStudioView(
                model: VideoEditorModel(
                    projectID: project.id, backend: environment.videoEditing,
                    authorDevice: environment.configuration.deviceName, outbox: environment.outbox
                ),
                downloads: environment.service,
                history: ProjectHistoryModel(projectID: project.id, service: environment.history)
            )
        case .audio:
            AudioStudioView(
                model: AudioEditorModel(
                    projectID: project.id, backend: environment.audioEditing,
                    authorDevice: environment.configuration.deviceName, outbox: environment.outbox
                ),
                downloads: environment.service,
                history: ProjectHistoryModel(projectID: project.id, service: environment.history)
            )
        }
    }
}
#endif
