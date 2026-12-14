// NOT COMPILED ON LINUX (SwiftUI): skeleton, never built. GenerationModel is tested on Linux.
#if canImport(SwiftUI)
import CreativeAIStudioClient
import CreativeAIStudioCore
import SwiftUI

/// Generation: what this server can generate, a prompt, the user's generations. Without
/// an engine it says "not available on this server" and shows no fake result.
struct GenerationView: View {
    @State var model: GenerationModel
    @State private var prompt = ""
    @State private var kind: GenerationKind = .image

    var body: some View {
        List {
            MessageBanner(message: model.message) { model.message = nil }
            switch model.availability {
            case .unknown:
                ProgressView()
            case .notAvailable:
                ContentUnavailableView(GenerationModel.notAvailableMessage.text, systemImage: "sparkles")
            case .available(let kinds, _):
                Section("New") {
                    Picker("Kind", selection: $kind) {
                        ForEach(kinds, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
                    }
                    TextField("Prompt", text: $prompt, axis: .vertical)
                    Button("Generate") { Task { if await model.submit(GenerationDraft(kind: kind, prompt: prompt)) != nil { prompt = "" } } }
                        .frame(minHeight: 44)
                        .disabled(model.isSubmitting)
                    if model.failedDraft != nil {
                        Button("Retry", systemImage: "arrow.clockwise") { Task { await model.retrySubmission() } }
                    }
                }
            }
            Section("Generations") {
                if model.generations.isEmpty {
                    Text("No generation yet.").foregroundStyle(.secondary).frame(minHeight: 44)
                }
                ForEach(model.generations, id: \.id) { generation in
                    VStack(alignment: .leading) {
                        Text(generation.prompt).lineLimit(2)
                        HStack {
                            Text(generation.status.rawValue.capitalized)
                            if !generation.status.isFinal { ProgressView(value: Double(generation.progress), total: 100) }
                        }
                        .font(.caption).foregroundStyle(.secondary)
                        if let error = generation.error { Text(error.message).font(.caption).foregroundStyle(StudioTheme.danger) }
                    }
                    .frame(minHeight: 44)
                    .swipeActions {
                        if !generation.status.isFinal {
                            Button("Cancel", role: .destructive) { Task { await model.cancel(generation) } }
                        }
                    }
                }
            }
        }
        .navigationTitle("Generation")
        .task { await model.load() }
        .task(id: model.needsPolling) {
            while model.needsPolling, !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3))
                await model.refreshActive()
            }
        }
    }
}
#endif
