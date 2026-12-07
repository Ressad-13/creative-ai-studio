import Foundation
import HTTPTypes
import OpenAPIRuntime

/// Adds `Authorization: Bearer <access token>` to every protected operation and, when
/// the server answers 401, refreshes the session once and retries the request once.
///
/// * Public operations (sign-in, refresh, sign-up, password reset, health...) never
///   receive the token and never trigger a refresh: their 401 (invalid_credentials,
///   invalid_refresh_token) goes straight to the caller.
/// * A request is retried at most once; if the retried request still gets 401, that
///   response is returned (no loop).
/// * When the refresh token is refused, the store is cleared, `onSessionExpired` is
///   called once for that request, and the original 401 response is returned, so the
///   caller maps it to the code `unauthorized`.
/// * Request bodies that can be read only once are buffered (the JSON API limits
///   bodies to 1 MiB) so that the retry can resend them.
public struct AuthenticationMiddleware: ClientMiddleware {
    /// Operation IDs of contracts/openapi.json without a security requirement.
    /// AuthenticationMiddlewareTests checks this list against the document.
    public static let publicOperationIDs: Set<String> = [
        "create_account_api_v1_accounts_post",
        "confirm_email_api_v1_accounts_email_verification_post",
        "sign_in_api_v1_auth_sessions_post",
        "refresh_api_v1_auth_refresh_post",
        "request_password_reset_api_v1_auth_password_reset_post",
        "confirm_password_reset_api_v1_auth_password_reset_confirm_post",
        "health_health_get",
        "live_health_live_get",
        "ready_health_ready_get",
        "upload_content_api_v1_media__media_id__content_put",
        "media_file_api_v1_media__media_id__file_get",
        "thumbnail_file_api_v1_media__media_id__thumbnail_file_get",
    ]

    /// Largest one-shot request body buffered for a possible retry.
    public static let maxBufferedBodyBytes = 2 * 1024 * 1024

    private let tokens: any TokenStore
    private let refresher: TokenRefresher
    private let onSessionExpired: (@Sendable () async -> Void)?

    public init(
        tokens: any TokenStore,
        refresher: TokenRefresher,
        onSessionExpired: (@Sendable () async -> Void)? = nil
    ) {
        self.tokens = tokens
        self.refresher = refresher
        self.onSessionExpired = onSessionExpired
    }

    public func intercept(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
    ) async throws -> (HTTPResponse, HTTPBody?) {
        if Self.publicOperationIDs.contains(operationID) {
            return try await next(request, body, baseURL)
        }
        let body = try await Self.replayable(body)
        let accessToken = await tokens.load()?.accessToken
        let (response, responseBody) = try await next(Self.authorized(request, accessToken), body, baseURL)
        guard response.status == .unauthorized, accessToken != nil else {
            return (response, responseBody)
        }
        let fresh: TokenPair
        do {
            fresh = try await refresher.refresh(after: accessToken)
        } catch TokenRefresher.Failure.sessionExpired {
            await onSessionExpired?()
            return (response, responseBody)
        }
        return try await next(Self.authorized(request, fresh.accessToken), body, baseURL)
    }

    static func authorized(_ request: HTTPRequest, _ accessToken: String?) -> HTTPRequest {
        var request = request
        if let accessToken {
            request.headerFields[.authorization] = "Bearer \(accessToken)"
        } else {
            request.headerFields[.authorization] = nil
        }
        return request
    }

    static func replayable(_ body: HTTPBody?) async throws -> HTTPBody? {
        guard let body, body.iterationBehavior == .single else { return body }
        return HTTPBody(try await Data(collecting: body, upTo: maxBufferedBodyBytes))
    }
}
