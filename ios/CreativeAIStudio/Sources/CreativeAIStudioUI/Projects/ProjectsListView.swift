#if canImport(SwiftUI)
import CreativeAIStudioClient
import CreativeAIStudioCore
import SwiftUI

/// Projects list with pagination, creation and pull to refresh.
struct ProjectsListView: View {
    @State var model: ProjectsListModel
    let service: any ProjectsService
    @State private var newName = ""
    @State private var newKind: ProjectKind = .photo
    @State private var showingNew = false

    var body: some View {
        NavigationStack {
            List {
                MessageBanner(message: model.message) { model.message = nil }
                ForEach(model.projects, id: \.id) { project in
                    NavigationLink(value: project.id) {
                        VStack(alignment: .leading) {
                            Text(project.name).font(.headline)
                            Text(project.kind.rawValue.capitalized).font(.subheadline).foregroundStyle(.secondary)
                        }
                        .frame(minHeight: 44)
                    }
                    .swipeActions {
                        Button("Move to trash", systemImage: "trash", role: .destructive) {
                            Task { await model.trash(project) }
                        }
                    }
                }
                if model.canLoadMore {
                    ProgressView().task { await model.loadMore() }
                }
            }
            .overlay {
                if model.hasLoaded && model.projects.isEmpty {
                    ContentUnavailableView("No projects yet", systemImage: "square.stack")
                }
            }
            .navigationTitle("Projects")
            .navigationDestination(for: String.self) { id in
                if let project = model.projects.first(where: { $0.id == id }) {
                    ProjectDetailView(model: ProjectDetailModel(project: project, service: service)) { model.replace($0) }
                }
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
#endif
