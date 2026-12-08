import CreativeAIStudioAPI

// Short names for the generated schemas used by the application.
public typealias Account = Components.Schemas.AccountResponse
public typealias Project = Components.Schemas.Project
public typealias ProjectKind = Components.Schemas.Project.KindPayload
public typealias ProjectOperation = Components.Schemas.ProjectOperation
public typealias PhotoStateResponse = Components.Schemas.PhotoState
public typealias Media = Components.Schemas.Media
public typealias MediaStatus = Components.Schemas.Media.StatusPayload
public typealias UploadTarget = Components.Schemas.UploadTarget
public typealias Job = Components.Schemas.Job

/// A page of a cursor-paginated list ({"items": [...], "next_cursor": ...}).
public struct Page<Item: Sendable>: Sendable {
    public var items: [Item]
    public var nextCursor: String?

    public init(items: [Item], nextCursor: String?) {
        self.items = items
        self.nextCursor = nextCursor
    }
}

/// A media record created by POST /api/v1/media, with its signed upload target.
public struct MediaUpload: Sendable {
    public var media: Media
    public var target: UploadTarget

    public init(media: Media, target: UploadTarget) {
        self.media = media
        self.target = target
    }
}

/// Where an interrupted upload resumes (GET /api/v1/media/{id}/upload-status).
public struct UploadState: Sendable, Equatable {
    public var receivedBytes: Int
    public var sizeBytes: Int
    /// A fresh signed target while the media waits for its content; nil afterwards.
    public var target: UploadTarget?

    public init(receivedBytes: Int, sizeBytes: Int, target: UploadTarget?) {
        self.receivedBytes = receivedBytes
        self.sizeBytes = sizeBytes
        self.target = target
    }
}

// Studios, generation, media links (contract at integration 576fc9f).
public typealias VideoStateResponse = Components.Schemas.VideoState
public typealias VideoClipResponse = Components.Schemas.VideoClipState
public typealias AudioStateResponse = Components.Schemas.AudioState
public typealias OperationCatalog = Components.Schemas.OperationCatalog
public typealias SignedLink = Components.Schemas.SignedLink
public typealias MediaPreview = Components.Schemas.MediaPreview
public typealias Generation = Components.Schemas.Generation
public typealias GenerationKind = Components.Schemas.Generation.KindPayload
public typealias GenerationStatus = Components.Schemas.Generation.StatusPayload
public typealias GenerationCapabilities = Components.Schemas.GenerationCapabilities
public typealias ImageGenerationRequest = Components.Schemas.ImageGenerationCreate
public typealias VideoGenerationRequest = Components.Schemas.VideoGenerationCreate
public typealias ImageGenerationParameters = Components.Schemas.ImageParameters
public typealias VideoGenerationParameters = Components.Schemas.VideoParameters
/// The body of POST /api/v1/generations (discriminated by kind).
public typealias GenerationRequest = Operations.CreateGenerationApiV1GenerationsPost.Input.Body.JsonPayload
