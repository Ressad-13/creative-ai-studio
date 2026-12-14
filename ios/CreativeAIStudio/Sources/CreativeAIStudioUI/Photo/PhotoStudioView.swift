// NOT COMPILED ON LINUX (SwiftUI, CoreImage): skeleton written against the iOS 17 SDK,
// never built; needs macOS + Xcode.
#if canImport(SwiftUI) && canImport(CoreImage)
import CoreImage
import CreativeAIStudioClient
import CreativeAIStudioCore
import SwiftUI

/// The photo studio of a project: loads the photo state, then the original of its
/// source media (signed download, cache, ImageIO decoding on the device, HEIC included)
/// through PhotoSourceLoader. An unsupported format shows a message; the original is kept.
struct PhotoStudioScreen: View {
    @State var editor: PhotoEditorModel
    @State var loader: PhotoSourceLoader<CoreImagePhotoDecoder>
    let project: Project
    let environment: AppEnvironment
    @State private var exports = PhotoExportQueue(
        encoder: CoreImagePhotoExportEncoder(), library: PhotoLibraryExportDestination(),
        directory: AppEnvironment.exportsDirectory()
    )

    var body: some View {
        PhotoStudioView(
            model: editor, source: loader.image, exports: exports, projectName: project.name,
            history: ProjectHistoryModel(projectID: project.id, service: environment.history)
        )
            .overlay(alignment: .top) {
                if let message = loader.message {
                    Text(message.text).font(.callout).padding().background(.thinMaterial, in: .rect(cornerRadius: 8))
                        .padding()
                }
                if case .loading = loader.phase { ProgressView("Opening the original") }
            }
            .task(id: editor.state.sourceMediaID) {
                guard editor.isLoaded else { return }
                await loader.load(sourceMediaID: editor.state.sourceMediaID)
            }
            .task { await editor.loadCapabilities(from: environment.service) }
    }
}

/// Photo studio: viewer with zoom and pan, adjustments panel (white balance, tone and
/// levels, color), geometry tools, history with undo and redo, export, and the offline
/// state of the edits.
struct PhotoStudioView: View {
    @State var model: PhotoEditorModel
    let source: CIImage?
    let exports: PhotoExportQueue<CoreImagePhotoExportEncoder>
    let projectName: String
    @State var history: ProjectHistoryModel
    @State private var selectedTool: PhotoTool?
    @State private var showingAdjust = false
    @State private var showingHistory = false
    @State private var showingExport = false
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        VStack(spacing: 0) {
            MessageBanner(message: model.message) { model.message = nil }
            if model.waitingCount > 0 {
                WaitingEditsBanner(count: model.waitingCount) { Task { await model.synchronize() } }
            }
            PhotoViewer(source: source, plan: model.renderPlan)
            if let selectedTool {
                ToolControl(tool: selectedTool, model: model, sourceSize: source?.extent.size)
                    .padding(.horizontal)
            }
            ToolPanel(
                tools: model.tools.tools.filter { $0.group == .geometry }, isEnabled: model.isEnabled,
                selected: $selectedTool, showAdjust: { showingAdjust = true }
            )
        }
        .navigationTitle("Photo")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button("Undo", systemImage: "arrow.uturn.backward") { Task { await model.undo() } }
                    .disabled(!model.canUndo)
                Button("Redo", systemImage: "arrow.uturn.forward") { Task { await model.redo() } }
                    .disabled(!model.canRedo)
                Menu("More", systemImage: "ellipsis.circle") {
                    Button("History", systemImage: "clock.arrow.circlepath") { showingHistory = true }
                    Button("Export", systemImage: "square.and.arrow.up") { showingExport = true }
                    Button("Reset all edits", systemImage: "arrow.counterclockwise", role: .destructive) {
                        Task { await model.resetAll() }
                    }
                    .disabled(model.state.isNeutral)
                    if model.failedOperation != nil {
                        Button("Retry", systemImage: "arrow.clockwise") { Task { await model.retryFailedCommit() } }
                    }
                }
            }
        }
        .sheet(isPresented: $showingAdjust) {
            PhotoAdjustPanel(model: model)
                .presentationDetents([.medium, .large])
                .presentationBackgroundInteraction(.enabled(upThrough: .medium))
        }
        .sheet(isPresented: $showingHistory) {
            HistorySheet(
                history: history, effectiveSequences: model.editor.effectiveSequences, canUndo: model.canUndo,
                canRedo: model.canRedo, undo: { await model.undo() }, redo: { await model.redo() }
            )
        }
        .sheet(isPresented: $showingExport) {
            PhotoExportSheet(queue: exports, image: source, state: model.state, projectID: model.projectID, projectName: projectName)
        }
        .overlay { if model.isLoading { ProgressView() } }
        .task { await model.load() }
        .onChange(of: scenePhase) { _, phase in
            // No push: edits kept offline are sent when the app comes back.
            if phase == .active, model.waitingCount > 0 { Task { await model.synchronize() } }
        }
    }
}

/// Edits kept on the device until the server can be reached.
struct WaitingEditsBanner: View {
    let count: Int
    let retry: () -> Void

    var body: some View {
        HStack {
            Image(systemName: "icloud.slash").accessibilityHidden(true)
            Text(count == 1 ? "1 edit saved on this device, not sent yet." : "\(count) edits saved on this device, not sent yet.")
                .font(.footnote)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button("Send now", action: retry).frame(minWidth: 44, minHeight: 44)
        }
        .padding(.horizontal)
        .background(.thinMaterial)
        .accessibilityElement(children: .combine)
    }
}

/// The rendered photo, with pinch to zoom, drag to pan and double tap to reset.
private struct PhotoViewer: View {
    let source: CIImage?
    let plan: PhotoRenderPlan
    @State private var scale: CGFloat = 1
    @State private var offset: CGSize = .zero
    @GestureState private var pinch: CGFloat = 1
    @GestureState private var drag: CGSize = .zero
    private static let context = CIContext()
    private let renderer = CoreImagePhotoRenderer()

    var body: some View {
        GeometryReader { _ in
            Group {
                if let image = rendered() {
                    Image(decorative: image, scale: 1)
                        .resizable()
                        .scaledToFit()
                        .scaleEffect(scale * pinch)
                        .offset(x: offset.width + drag.width, y: offset.height + drag.height)
                } else {
                    ContentUnavailableView("No photo", systemImage: "photo")
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(Rectangle())
            .gesture(
                MagnifyGesture()
                    .updating($pinch) { value, state, _ in state = value.magnification }
                    .onEnded { value in scale = min(8, max(1, scale * value.magnification)) }
                    .simultaneously(with: DragGesture()
                        .updating($drag) { value, state, _ in state = value.translation }
                        .onEnded { value in
                            offset.width += value.translation.width
                            offset.height += value.translation.height
                        })
            )
            .onTapGesture(count: 2) {
                scale = 1
                offset = .zero
            }
        }
        .clipped()
        .accessibilityLabel("Edited photo")
    }

    private func rendered() -> CGImage? {
        guard let source, let output = try? renderer.render(source, plan: plan) else { return nil }
        // Full-resolution rendering on every change; a downscaled preview is to come.
        return Self.context.createCGImage(output, from: output.extent)
    }
}

/// The "Adjust" entry (opens the adjustments panel) and the geometry tools.
private struct ToolPanel: View {
    let tools: [PhotoTool]
    let isEnabled: (PhotoTool) -> Bool
    @Binding var selected: PhotoTool?
    let showAdjust: () -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack {
                Button(action: showAdjust) {
                    Label("Adjust", systemImage: "slider.horizontal.3").labelStyle(.titleAndIcon).font(.caption)
                }
                .frame(minWidth: 44, minHeight: 44)
                ForEach(tools) { tool in
                    Button {
                        selected = selected == tool ? nil : tool
                    } label: {
                        Label(tool.title, systemImage: tool.symbol)
                            .labelStyle(.titleAndIcon)
                            .font(.caption)
                    }
                    .frame(minWidth: 44, minHeight: 44)
                    .foregroundStyle(selected == tool ? StudioTheme.accent : .primary)
                    .disabled(!isEnabled(tool))
                    .accessibilityAddTraits(selected == tool ? .isSelected : [])
                }
            }
            .padding(.horizontal)
        }
    }
}

/// The control of the selected tool: previews while moving, commits on release.
private struct ToolControl: View {
    let tool: PhotoTool
    let model: PhotoEditorModel
    let sourceSize: CGSize?
    @State private var value: Double = 0

    var body: some View {
        switch tool.control {
        case .slider(let field):
            AdjustSlider(field: field, model: model)
        case .rotate:
            HStack {
                Button("Rotate right", systemImage: "rotate.right") {
                    let turns = (model.state.rotation.quarterTurns + 1) % 4
                    Task { await model.commit(.rotate(quarterTurns: turns)) }
                }
                .frame(minWidth: 44, minHeight: 44)
                Slider(value: $value, in: PhotoEditState.angleRange) { editing in
                    if !editing { Task { await model.commit(.rotate(angle: value)) } }
                }
                .onChange(of: value) { _, newValue in model.preview(.rotate(angle: newValue)) }
                .onAppear { value = model.state.rotation.angle }
                .accessibilityLabel("Straighten")
            }
        case .flip:
            HStack {
                Button("Flip horizontally", systemImage: "arrow.left.and.right") {
                    Task { await model.commit(.flip(horizontal: !model.state.flip.horizontal)) }
                }
                .frame(minWidth: 44, minHeight: 44)
                Button("Flip vertically", systemImage: "arrow.up.and.down") {
                    Task { await model.commit(.flip(vertical: !model.state.flip.vertical)) }
                }
                .frame(minWidth: 44, minHeight: 44)
            }
        case .crop:
            // Interactive crop handles are to come; aspect presets and reset for now.
            HStack {
                ForEach(["1:1", "4:3", "16:9"], id: \.self) { ratio in
                    Button(ratio) { commitCrop(ratio) }
                        .frame(minWidth: 44, minHeight: 44)
                        .disabled(sourceSize == nil)
                }
                Button("Reset") { Task { await model.commit(.crop(.full)) } }
                    .frame(minWidth: 44, minHeight: 44)
            }
        }
    }

    private func commitCrop(_ ratio: String) {
        guard let size = sourceSize,
            let crop = PhotoEditState.Crop.centered(
                aspectRatio: ratio, sourceWidth: Int(size.width), sourceHeight: Int(size.height),
                quarterTurns: model.state.rotation.quarterTurns
            )
        else { return }
        Task { await model.commit(.crop(crop)) }
    }
}
#endif
