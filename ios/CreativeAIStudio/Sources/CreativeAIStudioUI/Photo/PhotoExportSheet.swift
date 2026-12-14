// NOT COMPILED ON LINUX (SwiftUI, CoreImage): written against the iOS 17 SDK, never built;
// needs macOS + Xcode. PhotoExportQueue (Core) is tested on Linux with fakes.
#if canImport(SwiftUI) && canImport(CoreImage)
import CoreImage
import CreativeAIStudioCore
import SwiftUI

/// Export settings and the export queue: rendered and encoded on the device, saved to
/// Photos or offered through the share sheet. The original media is never changed.
struct PhotoExportSheet: View {
    let queue: PhotoExportQueue<CoreImagePhotoExportEncoder>
    let image: CIImage?
    let state: PhotoEditState
    let projectID: String
    let projectName: String
    @State private var settings = PhotoExportSettings()
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section("Format") {
                    Picker("Format", selection: $settings.format) {
                        ForEach(queue.availableFormats, id: \.self) { Text($0.title).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    if settings.format.hasQuality {
                        VStack(alignment: .leading) {
                            Text("Quality \(Int(settings.quality * 100)) %")
                            Slider(value: $settings.quality, in: PhotoExportSettings.qualityRange, step: 0.05)
                                .accessibilityLabel("Quality")
                                .accessibilityValue("\(Int(settings.quality * 100)) percent")
                        }
                        .frame(minHeight: 44)
                    }
                    Picker("Size", selection: $settings.maxPixelSize) {
                        ForEach(PhotoExportSettings.sizePresets, id: \.self) { size in
                            Text(size.map { "\($0) px" } ?? "Full resolution").tag(size)
                        }
                    }
                    .frame(minHeight: 44)
                }
                Section("Destination") {
                    Picker("Destination", selection: $settings.destination) {
                        if queue.canSaveToLibrary { Text("Photos").tag(PhotoExportDestinationKind.photoLibrary) }
                        Text("Share or save to Files").tag(PhotoExportDestinationKind.shareSheet)
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                }
                Section {
                    Button("Export") {
                        guard let image else { return }
                        queue.enqueue(image: image, state: state, projectID: projectID, projectName: projectName, settings: settings)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .disabled(image == nil || !settings.isValid)
                    if image == nil {
                        Text("Open the photo first: the export is rendered from the original on this device.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                if !queue.jobs.isEmpty {
                    Section("Exports") {
                        ForEach(queue.jobs) { job in ExportRow(job: job, queue: queue, image: image) }
                        Button("Clear finished") { queue.clearFinished() }.frame(minHeight: 44)
                    }
                }
            }
            .navigationTitle("Export")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .onAppear {
                if !queue.availableFormats.contains(settings.format) { settings.format = .jpeg }
                if !queue.canSaveToLibrary { settings.destination = .shareSheet }
            }
        }
    }
}

private struct ExportRow: View {
    let job: PhotoExportJob
    let queue: PhotoExportQueue<CoreImagePhotoExportEncoder>
    let image: CIImage?

    var body: some View {
        HStack {
            VStack(alignment: .leading) {
                Text(job.fileName).lineLimit(1).truncationMode(.middle)
                status.font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            switch job.status {
            case .queued:
                Button("Cancel", role: .cancel) { queue.cancel(job.id) }.frame(minWidth: 44, minHeight: 44)
            case .rendering, .saving:
                ProgressView()
            case .readyToShare(let url):
                ShareLink(item: url) { Label("Share", systemImage: "square.and.arrow.up") }
                    .frame(minWidth: 44, minHeight: 44)
            case .failed:
                Button("Retry") { queue.retry(job.id, image: image) }.frame(minWidth: 44, minHeight: 44)
            case .savedToLibrary, .cancelled:
                EmptyView()
            }
        }
        .frame(minHeight: 44)
    }

    @ViewBuilder private var status: some View {
        switch job.status {
        case .queued: Text("Waiting")
        case .rendering: Text("Rendering on this device")
        case .saving: Text("Saving to Photos")
        case .savedToLibrary: Text("Saved to Photos")
        case .readyToShare: Text("Ready to share")
        case .failed(let message): Text(message.text)
        case .cancelled: Text("Cancelled")
        }
    }
}
#endif
