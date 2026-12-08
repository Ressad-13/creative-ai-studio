import CreativeAIStudioAPI
import Foundation
import OpenAPIRuntime

/// A stable error code of the API (ErrorResponse.error.code, API_CONTRACTS.md section 3).
/// Unknown codes are kept as they are, so a newer server never breaks the client.
public struct APIErrorCode: RawRepresentable, Hashable, Sendable, ExpressibleByStringLiteral {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }
    public init(stringLiteral value: String) { self.rawValue = value }

    // Generic codes (derived from the HTTP status by the backend).
    public static let unauthorized: Self = "unauthorized"
    public static let forbidden: Self = "forbidden"
    public static let notFound: Self = "not_found"
    public static let validationError: Self = "validation_error"
    public static let requestTooLarge: Self = "request_too_large"
    public static let tooManyRequests: Self = "too_many_requests"
    public static let internalError: Self = "internal_error"
    // Accounts and authentication.
    public static let emailTaken: Self = "email_taken"
    public static let invalidCredentials: Self = "invalid_credentials"
    public static let invalidRefreshToken: Self = "invalid_refresh_token"
    public static let invalidToken: Self = "invalid_token"
    public static let tooManyAttempts: Self = "too_many_attempts"
    // Projects and history.
    public static let versionConflict: Self = "version_conflict"
    public static let invalidIfMatch: Self = "invalid_if_match"
    public static let sequenceConflict: Self = "sequence_conflict"
    public static let projectInTrash: Self = "project_in_trash"
    public static let projectNotInTrash: Self = "project_not_in_trash"
    public static let projectNotFound: Self = "project_not_found"
    public static let nothingToUndo: Self = "nothing_to_undo"
    public static let nothingToRedo: Self = "nothing_to_redo"
    public static let reservedOperationType: Self = "reserved_operation_type"
    public static let invalidCursor: Self = "invalid_cursor"
    // Photo operations and state.
    public static let invalidOperationParameters: Self = "invalid_operation_parameters"
    public static let unknownOperationType: Self = "unknown_operation_type"
    public static let notAPhotoProject: Self = "not_a_photo_project"
    public static let mediaNotFound: Self = "media_not_found"
    public static let mediaNotAnImage: Self = "media_not_an_image"
    // Media and jobs.
    public static let unsupportedMediaType: Self = "unsupported_media_type"
    public static let fileTooLarge: Self = "file_too_large"
    public static let invalidSignature: Self = "invalid_signature"
    public static let offsetMismatch: Self = "offset_mismatch"
    public static let uploadIncomplete: Self = "upload_incomplete"
    public static let uploadClosed: Self = "upload_closed"
    public static let checksumMismatch: Self = "checksum_mismatch"
    public static let contentTypeMismatch: Self = "content_type_mismatch"
    public static let invalidContentRange: Self = "invalid_content_range"
    public static let rangeNotSatisfiable: Self = "range_not_satisfiable"
    public static let mediaNotReady: Self = "media_not_ready"
    public static let thumbnailNotReady: Self = "thumbnail_not_ready"
    public static let jobNotCancellable: Self = "job_not_cancellable"
    // Video and audio operations and states.
    public static let notAVideoProject: Self = "not_a_video_project"
    public static let notAnAudioProject: Self = "not_an_audio_project"
    public static let mediaNotAVideo: Self = "media_not_a_video"
    public static let mediaNotAudio: Self = "media_not_audio"
    public static let clipNotFound: Self = "clip_not_found"
    public static let clipAlreadyExists: Self = "clip_already_exists"
    public static let tooManyClips: Self = "too_many_clips"
    public static let timeOutsideClip: Self = "time_outside_clip"
    public static let timeOutsideMedia: Self = "time_outside_media"
    public static let regionNotFound: Self = "region_not_found"
    public static let tooManyRegions: Self = "too_many_regions"
    // Generation.
    public static let generationEngineUnavailable: Self = "generation_engine_unavailable"
    public static let generationNotCancellable: Self = "generation_not_cancellable"
    public static let idempotencyKeyReused: Self = "idempotency_key_reused"
    public static let inputMediaUnavailable: Self = "input_media_unavailable"
    public static let inputMediaUnsupported: Self = "input_media_unsupported"
}

/// An error answered by the API, mapped from its ErrorResponse body.
public struct APIError: Error, Sendable, Equatable {
    public struct FieldError: Sendable, Equatable {
        /// Location of the invalid value, e.g. ["body", "password"].
        public var location: [String]
        public var message: String

        public init(location: [String], message: String) {
            self.location = location
            self.message = message
        }
    }

    public var status: Int
    public var code: APIErrorCode
    /// Message safe to show to the user (written by the server, in English).
    public var message: String
    /// Validation errors (code validation_error).
    public var details: [FieldError]
    /// received_bytes of an offset_mismatch error: where the upload must resume.
    public var receivedBytes: Int?
    /// current_version of a version_conflict error.
    public var currentVersion: Int?
    /// head_sequence of a sequence_conflict error: the project's current head.
    public var headSequence: Int?

    public init(
        status: Int, code: APIErrorCode, message: String, details: [FieldError] = [],
        receivedBytes: Int? = nil, currentVersion: Int? = nil, headSequence: Int? = nil
    ) {
        self.status = status
        self.code = code
        self.message = message
        self.details = details
        self.receivedBytes = receivedBytes
        self.currentVersion = currentVersion
        self.headSequence = headSequence
    }

    /// Maps a documented error response of the generated client.
    public init(status: Int, response: Components.Schemas.ErrorResponse) {
        let error = response.error
        let extra: [String: (any Sendable)?] = error.additionalProperties.value
        var fields: [FieldError] = []
        for detail in error.details ?? [] {
            let location: [String] = detail.location.map { (item) -> String in
                if let name = item.value1 { return name }
                if let index = item.value2 { return String(index) }
                return ""
            }
            fields.append(FieldError(location: location, message: detail.message))
        }
        let receivedBytes: Int? = Self.integer(extra["received_bytes"] ?? nil)
        let currentVersion: Int? = Self.integer(extra["current_version"] ?? nil)
        let headSequence: Int? = Self.integer(extra["head_sequence"] ?? nil)
        self.init(
            status: status,
            code: APIErrorCode(rawValue: error.code),
            message: error.message,
            details: fields,
            receivedBytes: receivedBytes,
            currentVersion: currentVersion,
            headSequence: headSequence
        )
    }

    /// Maps an undocumented response: decodes an ErrorResponse body when there is one,
    /// otherwise derives the code from the status like the backend does.
    public init(status: Int, payload: UndocumentedPayload) async {
        if let body = payload.body,
            let data = try? await Data(collecting: body, upTo: 1024 * 1024),
            let decoded = try? JSONDecoder().decode(Components.Schemas.ErrorResponse.self, from: data)
        {
            self.init(status: status, response: decoded)
        } else {
            self.init(status: status, code: Self.code(forStatus: status), message: "HTTP \(status)")
        }
    }

    /// The code the backend derives from a status when no specific code is given.
    public static func code(forStatus status: Int) -> APIErrorCode {
        switch status {
        case 401: .unauthorized
        case 403: .forbidden
        case 404: .notFound
        case 413: .requestTooLarge
        case 422: .validationError
        case 429: .tooManyRequests
        case 500...: .internalError
        default: APIErrorCode(rawValue: "http_\(status)")
        }
    }

    private static func integer(_ value: (any Sendable)?) -> Int? {
        switch value {
        case let int as Int: int
        case let double as Double: Int(exactly: double)
        case let string as String: Int(string)
        default: nil
        }
    }
}
