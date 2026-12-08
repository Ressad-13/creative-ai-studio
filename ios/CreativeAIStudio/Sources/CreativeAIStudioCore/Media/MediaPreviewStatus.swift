import CreativeAIStudioClient
import Foundation

/// How the library shows a media's preview (Media.preview {status, reason}).
public enum MediaPreviewStatus: Equatable, Sendable {
    /// The server has a thumbnail (GET /api/v1/media/{id}/thumbnail).
    case thumbnail
    /// It is being made: keep polling.
    case pending
    /// The server makes no preview of this format; the device decodes the original
    /// (HEIC photos, videos, audio). The original is kept.
    case decodedOnDevice(UserMessage)
    /// No preview at all for this file; the original is kept.
    case unavailable(UserMessage)
    /// Processing failed.
    case failed(UserMessage)

    public var message: UserMessage? {
        switch self {
        case .thumbnail, .pending: nil
        case .decodedOnDevice(let m), .unavailable(let m), .failed(let m): m
        }
    }
}

extension Media {
    /// The preview status and its user-facing message.
    public var previewStatus: MediaPreviewStatus {
        switch preview.status {
        case .available:
            return .thumbnail
        case .pending:
            return .pending
        case .failed:
            let detail = error?.message
            return .failed(UserMessage(
                key: "media.preview.processing_failed",
                text: detail.map { "Processing failed: \($0)" } ?? "Processing failed. The original is kept."
            ))
        case .unavailable:
            switch preview.reason {
            case .heic:
                return .decodedOnDevice(UserMessage(
                    key: "media.preview.heic", text: "HEIC photo: decoded on this device. The original is kept."
                ))
            case .raw:
                return .decodedOnDevice(UserMessage(
                    key: "media.preview.raw", text: "RAW photo: decoded on this device. The original is kept."
                ))
            case .video:
                return .decodedOnDevice(UserMessage(
                    key: "media.preview.video", text: "Video: previewed on this device. The original is kept."
                ))
            case .audio:
                return .decodedOnDevice(UserMessage(
                    key: "media.preview.audio", text: "Audio: played on this device. The original is kept."
                ))
            case .processingFailed:
                return .failed(UserMessage(key: "media.preview.processing_failed", text: "Processing failed. The original is kept."))
            case .notGenerated:
                return .unavailable(UserMessage(
                    key: "media.preview.not_generated", text: "No preview was made for this image. The original is kept."
                ))
            case .unsupportedFormat, nil:
                return .unavailable(UserMessage(
                    key: "media.preview.unsupported_format", text: "No preview for this file type. The original is kept."
                ))
            }
        }
    }
}
