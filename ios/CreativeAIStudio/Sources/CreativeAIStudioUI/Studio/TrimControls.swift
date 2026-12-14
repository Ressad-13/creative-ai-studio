// NOT COMPILED ON LINUX (SwiftUI): written against the iOS 17 SDK, never built; needs
// macOS + Xcode. TrimRange (Core) is tested on Linux.
#if canImport(SwiftUI)
import CreativeAIStudioClient
import CreativeAIStudioCore
import SwiftUI

/// In and out sliders of a basic cut over a media. The duration comes from the media
/// record (GET /api/v1/media/{id}); without it no trim is offered (nothing is guessed).
struct TrimControls: View {
    let mediaID: String
    let inMs: Int
    let outMs: Int?
    let downloads: any MediaDownloadService
    /// Called with the new range when a slider is released (one edit per release).
    let commit: (TrimRange) -> Void
    @State private var range: TrimRange?
    @State private var unavailable = false

    var body: some View {
        Group {
            if let range {
                VStack(alignment: .leading) {
                    slider("Start", value: range.inMs) { value in
                        var next = range
                        next.setIn(value)
                        self.range = next
                    }
                    slider("End", value: range.outMs) { value in
                        var next = range
                        next.setOut(value)
                        self.range = next
                    }
                    Text("Length \(TrimRange.label(range.lengthMs))").font(.caption).foregroundStyle(.secondary)
                }
            } else if unavailable {
                Text("The duration of this media is not known yet, so it cannot be cut.")
                    .font(.footnote).foregroundStyle(.secondary)
            } else {
                ProgressView()
            }
        }
        .task(id: "\(mediaID)-\(inMs)-\(outMs ?? -1)") { await load() }
    }

    private func slider(_ title: String, value: Int, set: @escaping (Int) -> Void) -> some View {
        let duration = Double(range?.durationMs ?? 1)
        return VStack(alignment: .leading, spacing: 2) {
            Text("\(title) \(TrimRange.label(value))").font(.subheadline).monospacedDigit()
            Slider(
                value: Binding(get: { Double(value) }, set: { set(Int($0)) }), in: 0...duration, step: 100
            ) { editing in
                if !editing, let range { commit(range) }
            }
            .accessibilityLabel(title)
            .accessibilityValue(TrimRange.label(value))
        }
        .frame(minHeight: 44)
    }

    private func load() async {
        let duration = try? await downloads.media(id: mediaID).durationMs
        range = TrimRange(inMs: inMs, outMs: outMs, durationMs: duration)
        unavailable = range == nil
    }
}
#endif
