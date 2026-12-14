// NOT COMPILED ON LINUX (SwiftUI, AVFoundation): skeleton written against the iOS 17 SDK,
// never built; needs macOS + Xcode. VideoEditorModel (Core) is tested on Linux.
#if canImport(SwiftUI)
import CreativeAIStudioClient
import CreativeAIStudioCore
import SwiftUI
#if canImport(AVKit)
import AVKit
#endif

/// Video studio: a player for the clip under the playhead and a timeline placeholder
/// drawing the real clips of the server's state (tracks, positions, lengths).
struct VideoStudioView: View {
    @State var model: VideoEditorModel
    let downloads: any MediaDownloadService
    @State var history: ProjectHistoryModel
    @State private var showingHistory = false
    @Environment(\.scenePhase) private var scenePhase
    @State private var playheadMs = 0
    @State private var selectedClip: String?
    #if canImport(AVKit)
    @State private var player = AVPlayer()
    #endif

    private var timelineLength: Int { max(model.state.durationMs ?? model.state.clips.map { $0.startMs + 10_000 }.max() ?? 0, 1000) }

    var body: some View {
        VStack(spacing: 0) {
            MessageBanner(message: model.message) { model.message = nil }
            if model.waitingCount > 0 {
                WaitingEditsBanner(count: model.waitingCount) { Task { await model.synchronize() } }
            }
            #if canImport(AVKit)
            VideoPlayer(player: player).frame(maxHeight: 280)
            #endif
            Slider(value: Binding(get: { Double(playheadMs) }, set: { playheadMs = Int($0) }), in: 0...Double(timelineLength))
                .padding(.horizontal)
                .accessibilityLabel("Playhead")
            TimelineView(state: model.state, length: timelineLength, playheadMs: playheadMs, selected: $selectedClip)
            HStack {
                Button("Split", systemImage: "scissors") { Task { await model.split(track: 0, atTimeline: playheadMs) } }
                Button("Mute", systemImage: "speaker.slash") {
                    guard let id = selectedClip, let clip = model.state.clip(id) else { return }
                    Task { await model.commit(.clipVolume(clipID: id, muted: !clip.muted)) }
                }
                .disabled(selectedClip == nil)
                Button("Remove", systemImage: "trash") {
                    guard let id = selectedClip else { return }
                    Task { await model.commit(.clipRemove(clipID: id)) }
                }
                .disabled(selectedClip == nil)
            }
            .frame(minHeight: 44)
            if let id = selectedClip, let clip = model.state.clip(id) {
                TrimControls(mediaID: clip.mediaID, inMs: clip.inMs, outMs: clip.outMs, downloads: downloads) { range in
                    Task { await model.commit(range.videoOperation(clipID: id)) }
                }
                .padding(.horizontal)
            }
        }
        .navigationTitle("Video")
        .toolbar {
            Button("Undo", systemImage: "arrow.uturn.backward") { Task { await model.undo() } }.disabled(!model.canUndo)
            Button("Redo", systemImage: "arrow.uturn.forward") { Task { await model.redo() } }.disabled(!model.canRedo)
            Button("History", systemImage: "clock.arrow.circlepath") { showingHistory = true }
        }
        .sheet(isPresented: $showingHistory) {
            HistorySheet(
                history: history, effectiveSequences: model.effectiveSequences, canUndo: model.canUndo,
                canRedo: model.canRedo, undo: { await model.undo() }, redo: { await model.redo() }
            )
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, model.waitingCount > 0 { Task { await model.synchronize() } }
        }
        .task { await model.load() }
        #if canImport(AVKit)
        .task(id: model.state.clips.first(where: { $0.covers(timeline: playheadMs) })?.mediaID) { await loadClipUnderPlayhead() }
        #endif
    }

    #if canImport(AVKit)
    /// Plays the original of the clip under the playhead from its signed link (streamed by
    /// AVPlayer; the original is never changed). A composition of all clips is to come.
    private func loadClipUnderPlayhead() async {
        guard let clip = model.state.clips.first(where: { $0.covers(timeline: playheadMs) }),
            let link = try? await downloads.downloadLink(mediaID: clip.mediaID), let url = URL(string: link.url)
        else { return }
        player.replaceCurrentItem(with: AVPlayerItem(url: url))
        await player.seek(to: CMTime(value: Int64(clip.sourcePoint(atTimeline: playheadMs)), timescale: 1000))
    }
    #endif
}

/// Tracks as rows, clips as bars at their real positions (placeholder for the editor).
private struct TimelineView: View {
    let state: VideoEditState
    let length: Int
    let playheadMs: Int
    @Binding var selected: String?

    var body: some View {
        GeometryReader { geometry in
            let scale = geometry.size.width / CGFloat(length)
            ZStack(alignment: .topLeading) {
                ForEach(state.clips) { clip in
                    let width = CGFloat(clip.durationMs ?? (length - clip.startMs)) * scale
                    RoundedRectangle(cornerRadius: 4)
                        .fill(clip.muted ? Color.gray : StudioTheme.accent.opacity(selected == clip.clipID ? 1 : 0.6))
                        .frame(width: max(width, 4), height: 36)
                        .offset(x: CGFloat(clip.startMs) * scale, y: CGFloat(clip.track) * 44)
                        .onTapGesture { selected = clip.clipID }
                        .accessibilityLabel("Clip on track \(clip.track + 1)")
                }
                Rectangle().fill(.red).frame(width: 2).offset(x: CGFloat(playheadMs) * scale)
            }
        }
        .frame(height: CGFloat((state.clips.map(\.track).max() ?? 0) + 1) * 44)
        .padding(.horizontal)
        .overlay { if state.clips.isEmpty { Text("No clip yet. Add a video from the library.").foregroundStyle(.secondary) } }
    }
}
#endif
