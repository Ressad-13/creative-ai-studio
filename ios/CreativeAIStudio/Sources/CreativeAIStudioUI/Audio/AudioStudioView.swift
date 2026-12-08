// NOT COMPILED ON LINUX (SwiftUI, AVFoundation): skeleton written against the iOS 17 SDK,
// never built; needs macOS + Xcode. AudioEditorModel (Core) is tested on Linux.
#if canImport(SwiftUI)
import CreativeAIStudioClient
import CreativeAIStudioCore
import SwiftUI
#if canImport(AVFoundation)
import AVFoundation
#endif

/// Audio studio: gain, fades, trim and regions of the server's state over a waveform
/// placeholder (the real waveform needs the decoded samples on the device).
struct AudioStudioView: View {
    @State var model: AudioEditorModel
    let downloads: any MediaDownloadService
    @State private var gain = 0.0
    #if canImport(AVFoundation)
    @State private var player = AVPlayer()
    #endif

    var body: some View {
        Form {
            MessageBanner(message: model.message) { model.message = nil }
            Section("Recording") {
                WaveformPlaceholder(state: model.state)
                #if canImport(AVFoundation)
                Button("Play", systemImage: "play") { Task { await play() } }
                    .frame(minHeight: 44)
                    .disabled(model.state.sourceMediaID == nil)
                #endif
            }
            Section("Gain: \(model.state.gainDb, specifier: "%.1f") dB") {
                Slider(value: $gain, in: StudioLimits.gainRange) { editing in
                    if !editing { Task { await model.commit(.gain(gain)) } }
                }
                .onChange(of: gain) { _, value in model.preview(.gain(value)) }
                .onAppear { gain = model.state.gainDb }
                .accessibilityLabel("Gain")
            }
            Section("Fades and trim") {
                LabeledContent("Fade in", value: "\(model.state.fade.fadeInMs) ms")
                LabeledContent("Fade out", value: "\(model.state.fade.fadeOutMs) ms")
                LabeledContent("Trim", value: "\(model.state.trim.inMs) – \(model.state.trim.outMs.map { "\($0)" } ?? "end") ms")
                Button("Remove trim") { Task { await model.commit(.trim(inMs: 0, outMs: nil)) } }
                    .disabled(!model.state.trim.isTrimmed)
            }
            Section("Regions") {
                ForEach(model.state.regions) { region in
                    LabeledContent(region.label ?? "Region", value: "\(region.startMs) – \(region.endMs) ms")
                        .swipeActions { Button("Remove", role: .destructive) { Task { await model.commit(.regionRemove(regionID: region.regionID)) } } }
                }
            }
        }
        .navigationTitle("Audio")
        .toolbar {
            Button("Undo", systemImage: "arrow.uturn.backward") { Task { await model.undo() } }.disabled(!model.canUndo)
            Button("Redo", systemImage: "arrow.uturn.forward") { Task { await model.redo() } }.disabled(!model.canRedo)
        }
        .task { await model.load() }
    }

    #if canImport(AVFoundation)
    /// Streams the original from its signed link, from the trim in point (gain and fades
    /// are not applied to playback yet).
    private func play() async {
        guard let id = model.state.sourceMediaID, let link = try? await downloads.downloadLink(mediaID: id),
            let url = URL(string: link.url)
        else { return }
        player.replaceCurrentItem(with: AVPlayerItem(url: url))
        await player.seek(to: CMTime(value: Int64(model.state.trim.inMs), timescale: 1000))
        player.play()
    }
    #endif
}

/// The trimmed range and the regions drawn on a bar.
private struct WaveformPlaceholder: View {
    let state: AudioEditState

    var body: some View {
        GeometryReader { geometry in
            let end = max(state.trim.outMs ?? 0, state.regions.map(\.endMs).max() ?? 0, 1)
            let scale = geometry.size.width / CGFloat(end)
            ZStack(alignment: .leading) {
                Rectangle().fill(.quaternary)
                ForEach(state.regions) { region in
                    Rectangle().fill(StudioTheme.accent.opacity(0.4))
                        .frame(width: CGFloat(region.endMs - region.startMs) * scale)
                        .offset(x: CGFloat(region.startMs) * scale)
                }
                Rectangle().fill(.black.opacity(0.3)).frame(width: CGFloat(state.trim.inMs) * scale)
            }
        }
        .frame(height: 60)
        .accessibilityLabel("Waveform")
    }
}
#endif
