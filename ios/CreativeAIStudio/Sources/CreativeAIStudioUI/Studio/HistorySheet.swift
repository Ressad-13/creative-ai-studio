// NOT COMPILED ON LINUX (SwiftUI): written against the iOS 17 SDK, never built; needs
// macOS + Xcode. ProjectHistoryModel (Core) is tested on Linux.
#if canImport(SwiftUI)
import CreativeAIStudioCore
import SwiftUI

/// The project's operation log, newest first (the same log as the web application),
/// with undo and redo. Undone edits are shown struck through.
struct HistorySheet: View {
    @State var history: ProjectHistoryModel
    let effectiveSequences: Set<Int>
    let canUndo: Bool
    let canRedo: Bool
    let undo: () async -> Void
    let redo: () async -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("History")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                    ToolbarItemGroup(placement: .bottomBar) {
                        Button("Undo", systemImage: "arrow.uturn.backward") { Task { await undo(); await history.refresh() } }
                            .disabled(!canUndo)
                        Spacer()
                        Button("Redo", systemImage: "arrow.uturn.forward") { Task { await redo(); await history.refresh() } }
                            .disabled(!canRedo)
                    }
                }
                .task {
                    history.setEffectiveSequences(effectiveSequences)
                    await history.refresh()
                }
                .onChange(of: effectiveSequences) { _, value in history.setEffectiveSequences(value) }
                .refreshable { await history.refresh() }
        }
    }

    @ViewBuilder private var content: some View {
        switch history.phase {
        case .idle, .loading:
            ProgressView("Loading the history")
        case .empty:
            ContentUnavailableView("No edits yet", systemImage: "clock.arrow.circlepath")
        case .failed(let message):
            ContentUnavailableView {
                Label("History unavailable", systemImage: "exclamationmark.triangle")
            } description: {
                Text(message.text)
            } actions: {
                Button("Try again") { Task { await history.refresh() } }.frame(minHeight: 44)
            }
        case .loaded:
            List(history.newestFirst) { entry in
                HistoryRow(entry: entry, undone: history.isUndone(entry))
            }
        }
    }
}

private struct HistoryRow: View {
    let entry: HistoryEntry
    let undone: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(entry.summary)
                .strikethrough(undone)
                .foregroundStyle(undone ? .secondary : .primary)
            HStack(spacing: 6) {
                Text("#\(entry.sequence)")
                if let device = entry.authorDevice { Text(device) }
                Text(entry.createdAt, style: .relative)
            }
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .frame(minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityHint(undone ? "Undone" : "")
    }
}
#endif
