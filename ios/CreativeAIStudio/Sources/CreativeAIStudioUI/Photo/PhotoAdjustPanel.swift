// NOT COMPILED ON LINUX (SwiftUI): written against the iOS 17 SDK, never built; needs
// macOS + Xcode. PhotoAdjustmentSection, PhotoCapabilities and PhotoEditorModel (Core) are
// tested on Linux.
#if canImport(SwiftUI)
import CreativeAIStudioCore
import SwiftUI

/// The advanced settings of the photo studio: white balance, tone and levels, color (all
/// photo.adjust), each with a reset; curves and HSL listed honestly as not available until
/// the server registers them.
struct PhotoAdjustPanel: View {
    let model: PhotoEditorModel

    var body: some View {
        List {
            ForEach(model.sections) { section in
                Section {
                    ForEach(section.fields, id: \.self) { field in
                        AdjustSlider(field: field, model: model)
                            .disabled(!model.isEnabled(model.tools.tool(id: field.rawValue) ?? fallbackTool(field)))
                    }
                } header: {
                    HStack {
                        Text(section.title)
                        Spacer()
                        Button("Reset") { Task { await model.reset(section) } }
                            .font(.footnote)
                            .frame(minWidth: 44, minHeight: 44)
                            .disabled(section.isNeutral(in: model.state))
                            .accessibilityLabel("Reset \(section.title)")
                    }
                }
            }
            Section("More tools") {
                ForEach(PhotoAdvancedFeature.allCases, id: \.self) { feature in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(feature.title)
                        if let message = model.capabilities.unavailableMessage(feature) {
                            Text(message.text).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    .frame(minHeight: 44, alignment: .leading)
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .listStyle(.insetGrouped)
    }

    private func fallbackTool(_ field: PhotoEditState.Adjustments.Field) -> PhotoTool {
        PhotoTool(id: field.rawValue, title: field.title, symbol: "slider.horizontal.3", group: .light, operationType: "photo.adjust", control: .slider(field))
    }
}

/// One adjust slider: previews while dragging, commits on release; VoiceOver reads the
/// formatted value and adjusts it by steps (each step is one edit).
struct AdjustSlider: View {
    let field: PhotoEditState.Adjustments.Field
    let model: PhotoEditorModel
    @State private var value: Double = 0
    @State private var isEditing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(field.title)
                Spacer()
                Text(field.formatted(value)).monospacedDigit().foregroundStyle(.secondary)
            }
            .font(.subheadline)
            Slider(value: $value, in: field.range, step: field.step) { editing in
                isEditing = editing
                if !editing { Task { await model.commit(.adjust([field: value])) } }
            }
            .onChange(of: value) { _, newValue in
                if isEditing { model.preview(.adjust([field: newValue])) }
            }
        }
        .frame(minHeight: 44)
        .onAppear { value = model.state.adjust[field] }
        .onChange(of: model.state.adjust[field]) { _, newValue in if !isEditing { value = newValue } }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(field.title)
        .accessibilityValue(field.formatted(value))
        .accessibilityAdjustableAction { direction in
            let next = field.stepped(value, by: direction == .increment ? 1 : -1)
            value = next
            Task { await model.commit(.adjust([field: next])) }
        }
    }
}
#endif
