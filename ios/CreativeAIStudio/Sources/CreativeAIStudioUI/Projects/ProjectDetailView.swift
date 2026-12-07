#if canImport(SwiftUI)
import CreativeAIStudioClient
import CreativeAIStudioCore
import SwiftUI

/// One project: details, rename, its media library.
struct ProjectDetailView: View {
    @State var model: ProjectDetailModel
    let onChange: (Project) -> Void
    @State private var name = ""

    var body: some View {
        Form {
            MessageBanner(message: model.message) { model.message = nil }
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
    }
}
#endif
