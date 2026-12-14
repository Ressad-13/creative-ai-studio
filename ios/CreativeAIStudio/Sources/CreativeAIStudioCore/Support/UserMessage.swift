import CreativeAIStudioClient
import Foundation

/// A message for the user, derived from an error. Texts are English defaults looked up
/// with String(localized:) on Apple platforms; a String Catalog is to be added in Xcode.
public struct UserMessage: Equatable, Sendable, Identifiable {
    public var id: String { key }
    /// Stable key (also the localization key).
    public var key: String
    public var text: String

    public init(key: String, text: String) {
        self.key = key
        self.text = text
    }

    public static func from(_ error: any Error) -> UserMessage {
        if case PhotoEditingError.unsupportedSchemaVersion = error {
            return .init(key: "photo.unsupported_version", text: "This photo was edited with a newer version of the app. Update the app to edit it.")
        }
        if case StudioStateError.unsupportedSchemaVersion(let namespace, _) = error {
            return .init(key: "\(namespace).unsupported_version", text: "This project was edited with a newer version of the app. Update the app to edit it.")
        }
        if let error = error as? PhotoExportError { return .export(error) }
        if case StudioOperationError.invalid = error {
            return .init(key: "studio.invalid_value", text: "This value is outside the allowed range.")
        }
        guard let error = error as? APIError else {
            if error is URLError || (error as NSError).domain == NSURLErrorDomain {
                return .init(key: "error.offline", text: "The server cannot be reached. Check the connection and try again.")
            }
            return .init(key: "error.unexpected", text: "Something went wrong. Try again.")
        }
        switch error.code {
        case .invalidCredentials:
            return .init(key: "error.invalid_credentials", text: "Wrong email or password.")
        case .emailTaken:
            return .init(key: "error.email_taken", text: "An account already uses this email address.")
        case .unauthorized, .invalidRefreshToken:
            return .init(key: "error.session_expired", text: "Your session has ended. Sign in again.")
        case .tooManyRequests, .tooManyAttempts:
            return .init(key: "error.rate_limited", text: "Too many attempts. Wait a moment and try again.")
        case .versionConflict, .sequenceConflict:
            return .init(key: "error.conflict", text: "This item was changed on another device. It has been reloaded.")
        case .notFound, .projectNotFound:
            return .init(key: "error.not_found", text: "This item no longer exists.")
        case .nothingToUndo:
            return .init(key: "error.nothing_to_undo", text: "There is nothing left to undo.")
        case .nothingToRedo:
            return .init(key: "error.nothing_to_redo", text: "There is nothing to redo.")
        case .notAPhotoProject:
            return .init(key: "error.not_a_photo_project", text: "This project is not a photo project.")
        case .notAVideoProject:
            return .init(key: "error.not_a_video_project", text: "This project has no video timeline.")
        case .notAnAudioProject:
            return .init(key: "error.not_an_audio_project", text: "This project has no audio edit.")
        case .invalidToken:
            return .init(key: "error.invalid_token", text: "This link is invalid or has expired. Ask for a new one.")
        case .generationEngineUnavailable:
            return .init(key: "generation.not_available", text: "Generation is not available on this server.")
        case .unsupportedMediaType:
            return .init(key: "error.unsupported_media", text: "This file type is not supported.")
        case .fileTooLarge, .requestTooLarge:
            return .init(key: "error.too_large", text: "This file is too large.")
        case .validationError:
            let first = error.details.first.map { "\($0.location.last ?? ""): \($0.message)" }
            return .init(key: "error.validation", text: first ?? error.message)
        default:
            // The server's message is safe to show (API_CONTRACTS.md section 3).
            return .init(key: "error.\(error.code.rawValue)", text: error.message)
        }
    }
}
