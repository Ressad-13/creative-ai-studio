#if canImport(SwiftUI)
import CreativeAIStudioClient
import PhotosUI
import CreativeAIStudioCore
import SwiftUI
import UniformTypeIdentifiers

/// Media library: grid, photo picker import, upload progress, processing status.
struct MediaLibraryView: View {
    @State var model: MediaLibraryModel
    @State private var picked: [PhotosPickerItem] = []
    @State private var kind: MediaKind?

    static func makeModel(service: any MediaService, projectID: String? = nil) -> MediaLibraryModel {
        let support = URL.applicationSupportDirectory
        return MediaLibraryModel(
            service: service,
            queue: UploadQueue(file: support.appendingPathComponent("uploads.json")),
            uploadDirectory: support.appendingPathComponent("Uploads", isDirectory: true),
            projectID: projectID
        )
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                MessageBanner(message: model.message) { model.message = nil }
                ForEach(Array(model.uploads.keys.sorted()), id: \.self) { key in
                    UploadRow(name: key, phase: model.uploads[key]!)
                }
                Picker("Show", selection: $kind) {
                    Text("All").tag(MediaKind?.none)
                    ForEach(MediaKind.allCases, id: \.self) { Text($0.title).tag(MediaKind?.some($0)) }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal)
                .frame(minHeight: 44)
                // Dynamic Type: larger text sizes get larger cells.
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 110), spacing: 2)], spacing: 2) {
                    ForEach(model.items(ofKind: kind), id: \.id) { media in
                        MediaCell(media: media)
                    }
                }
                if model.nextCursor != nil, model.loadError != nil {
                    // A page failed: no automatic retry loop, the user asks again.
                    Button("Load more") { Task { await model.loadMore() } }.frame(minHeight: 44)
                } else if model.canLoadMore {
                    // The next page loads when the end of the grid is reached.
                    ProgressView().frame(minHeight: 44).task(id: model.nextCursor) { await model.loadMore() }
                }
            }
            .overlay {
                switch model.phase {
                case .loading:
                    ProgressView("Loading the library")
                case .empty:
                    ContentUnavailableView(
                        "No media yet", systemImage: "photo.on.rectangle",
                        description: Text("Import photos and videos with the + button.")
                    )
                case .failed(let message):
                    ContentUnavailableView {
                        Label("Library unavailable", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(message.text)
                    } actions: {
                        Button("Try again") { Task { await model.refresh() } }.frame(minHeight: 44)
                    }
                case .idle, .loaded:
                    EmptyView()
                }
            }
            .navigationTitle("Library")
            .toolbar {
                PhotosPicker(selection: $picked, matching: .any(of: [.images, .videos])) {
                    Label("Import", systemImage: "plus")
                }
            }
            .onChange(of: picked) { _, items in
                Task { await importItems(items) }
            }
            .refreshable { await model.refresh() }
            .task {
                await model.refresh()
                await model.resumePendingUploads()
            }
            .task(id: model.needsPolling) {
                // No push notifications: poll while something is processed on the server.
                while model.needsPolling && !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(3))
                    await model.refresh()
                }
            }
        }
    }

    /// Copies each picked item into the upload directory, then uploads it.
    private func importItems(_ items: [PhotosPickerItem]) async {
        picked = []
        for item in items {
            guard let file = try? await item.loadTransferable(type: PickedFile.self) else { continue }
            let type = item.supportedContentTypes.first?.preferredMIMEType ?? "application/octet-stream"
            if let source = try? FileMediaSource(url: file.url, contentType: type) {
                await model.upload(source)
            }
        }
    }
}

/// A picked photo or video copied into Application Support/Uploads.
struct PickedFile: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .item) { received in
            let directory = URL.applicationSupportDirectory.appendingPathComponent("Uploads", isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let name = UUID().uuidString + "-" + received.file.lastPathComponent
            let destination = directory.appendingPathComponent(name)
            try FileManager.default.copyItem(at: received.file, to: destination)
            return PickedFile(url: destination)
        }
    }
}

struct UploadRow: View {
    let name: String
    let phase: MediaLibraryModel.UploadPhase

    var body: some View {
        HStack {
            switch phase {
            case .hashing: ProgressView(); Text("Preparing \(name)")
            case .uploading(let progress): ProgressView(value: progress); Text("\(Int(progress * 100)) %")
            case .confirming: ProgressView(); Text("Finishing")
            case .failed(let message): Text(message.text).foregroundStyle(StudioTheme.danger)
            }
        }
        .padding(.horizontal)
        .frame(minHeight: 44)
    }
}

struct MediaCell: View {
    let media: Media

    var body: some View {
        ZStack {
            Rectangle().fill(.quaternary)
            // Thumbnail: GET /api/v1/media/{id}/thumbnail gives a signed URL (to wire
            // with AsyncImage once the signed link is fetched per cell).
            Image(systemName: media.contentType.hasPrefix("video/") ? "video"
                : media.contentType.hasPrefix("audio/") ? "waveform" : "photo")
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            if media.status == .processing || media.previewStatus == .pending { ProgressView() }
            if let note = media.previewStatus.message {
                // HEIC/video/audio: decoded on the device; the original is always kept.
                Text(note.text)
                    .font(.caption2)
                    .lineLimit(3)
                    .padding(4)
                    .frame(maxHeight: .infinity, alignment: .bottom)
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .accessibilityElement()
        .accessibilityLabel(media.filename)
        .accessibilityHint(media.previewStatus.message?.text ?? "")
    }
}
#endif
