#if canImport(SwiftUI)
import CreativeAIStudioClient
import CreativeAIStudioCore
import SwiftUI

/// One project: details, rename, and its studios (by project kind).
struct ProjectDetailView: View {
    @State var model: ProjectDetailModel
    let navigation: NavigationModel
    let onChange: (Project) -> Void
    @State private var name = ""

    var body: some View {
        Form {
            MessageBanner(message: model.message) { model.message = nil }
            Section("Studios") {
                ForEach(StudioKind.available(for: model.project.kind), id: \.self) { kind in
                    Button {
                        navigation.openStudio(kind, for: model.project)
                    } label: {
                        Label("Open \(kind.rawValue) studio", systemImage: kind.symbol).frame(minHeight: 44)
                    }
                }
            }
            Section("Name") {
                TextField("Name", text: $name)
                    .onSubmit { Task { if await model.rename(to: name) { onChange(model.project) } } }
            }
            Section("Details") {
                LabeledContent("Kind", value: model.project.kind.rawValue.capitalized)
                LabeledContent("Edits", value: String(model.project.headSequence))
                LabeledContent("Updated", value: model.project.updatedAt.formatted(date: .abbreviated, time: .shortened))
            }
        }
        .navigationTitle(model.project.name)
        .onAppear { name = model.project.name }
        .onChange(of: model.project.name) { _, newValue in name = newValue }
        .refreshable { await model.reload() }
        .confirmationDialog(
            "This project was renamed on another device",
            // The buttons resolve the conflict (the cancel one also on a tap outside).
            isPresented: Binding(get: { model.conflict != nil }, set: { _ in }),
            titleVisibility: .visible,
            presenting: model.conflict
        ) { conflict in
            Button("Keep \"\(conflict.attemptedName)\"") { Task { if await model.resolveConflict(keepMine: true) { onChange(model.project) } } }
            Button("Keep \"\(conflict.serverName)\"", role: .cancel) { Task { await model.resolveConflict(keepMine: false) } }
        } message: { conflict in
            Text("Its name is now \"\(conflict.serverName)\". Which name do you want to keep?")
        }
    }
}

extension StudioKind {
    var symbol: String {
        switch self {
        case .photo: "photo"
        case .video: "film"
        case .audio: "waveform"
        }
    }
}
#endif
