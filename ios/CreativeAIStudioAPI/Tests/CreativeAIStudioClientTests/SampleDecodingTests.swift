import CreativeAIStudioAPI
import CreativeAIStudioClient
import Foundation
import Testing

/// Responses captured from the real backend decode through the generated client.
@Suite struct SampleDecodingTests {
    @Test func signInDecodesTokensAndAccount() async throws {
        let sample = try Sample.named("sign_in")
        let output = try await plainClient(MockTransport(sample: sample))
            .signInApiV1AuthSessionsPost(body: .json(.init(email: "a@example.com", password: "x")))
        let response = try output.created.body.json
        let expected = try sample.json()
        #expect(response.accessToken == expected["access_token"] as? String)
        #expect(response.account.email.hasSuffix("@example.com"))
        #expect(response.account.emailVerified == false)
        // Dates with microseconds ("…T13:06:01.463957Z").
        #expect(response.refreshExpiresAt > response.accessExpiresAt)
        let pair = TokenPair(response)
        #expect(pair.refreshToken == expected["refresh_token"] as? String)
    }

    @Test func refreshDecodes() async throws {
        let output = try await plainClient(MockTransport(sample: try Sample.named("refresh")))
            .refreshApiV1AuthRefreshPost(body: .json(.init(refreshToken: "r")))
        #expect(try output.ok.body.json.tokenType == .bearer)
    }

    @Test func reusedRefreshTokenMapsToInvalidRefreshToken() async throws {
        let output = try await plainClient(MockTransport(sample: try Sample.named("refresh_reused")))
            .refreshApiV1AuthRefreshPost(body: .json(.init(refreshToken: "r")))
        let error = APIError(status: 401, response: try output.unauthorized.body.json)
        #expect(error.code == .invalidRefreshToken)
    }

    @Test func accountErrorsMapToTheirCodes() async throws {
        let client = plainClient(MockTransport(sample: try Sample.named("account_email_taken")))
        let taken = try await client.createAccountApiV1AccountsPost(
            body: .json(.init(email: "a@example.com", password: "0123456789"))
        )
        #expect(APIError(status: 409, response: try taken.conflict.body.json).code == .emailTaken)

        let invalid = try await plainClient(MockTransport(sample: try Sample.named("account_validation_error")))
            .createAccountApiV1AccountsPost(body: .json(.init(email: "a@example.com", password: "short")))
        let error = APIError(status: 422, response: try invalid.unprocessableContent.body.json)
        #expect(error.code == .validationError)
        #expect(error.details.first?.location == ["body", "password"])
        #expect(error.details.first?.message.contains("10 characters") == true)

        let signIn = try await plainClient(MockTransport(sample: try Sample.named("sign_in_invalid_credentials")))
            .signInApiV1AuthSessionsPost(body: .json(.init(email: "a@example.com", password: "x")))
        #expect(APIError(status: 401, response: try signIn.unauthorized.body.json).code == .invalidCredentials)
    }

    @Test func meDecodes() async throws {
        let ok = try await plainClient(MockTransport(sample: try Sample.named("me"))).getMeApiV1AccountsMeGet()
        #expect(try ok.ok.body.json.version >= 1)
        let unauthorized = try await plainClient(MockTransport(sample: try Sample.named("me_unauthorized")))
            .getMeApiV1AccountsMeGet()
        #expect(APIError(status: 401, response: try unauthorized.unauthorized.body.json).code == .unauthorized)
    }

    @Test func projectListKeepsNullableFields() async throws {
        let output = try await plainClient(MockTransport(sample: try Sample.named("project_list")))
            .listProjectsApiV1ProjectsGet(query: .init(limit: 10))
        let page = try output.ok.body.json
        #expect(page.items.count == 1)
        #expect(page.nextCursor == nil)
        #expect(page.items[0].deletedAt == nil)
        #expect(page.items[0].kind == .photo)
        #expect(page.items[0].headSequence == 0)
    }

    @Test func versionConflictCarriesTheCurrentVersion() async throws {
        let output = try await plainClient(MockTransport(sample: try Sample.named("project_version_conflict")))
            .updateProjectApiV1ProjectsProjectIdPatch(
                path: .init(projectId: UUID().uuidString), headers: .init(ifMatch: "1"), body: .json(.init(name: "x"))
            )
        let error = APIError(status: 409, response: try output.conflict.body.json)
        #expect(error.code == .versionConflict)
        #expect(error.currentVersion == 2)
    }

    @Test func notFoundMaps() async throws {
        let output = try await plainClient(MockTransport(sample: try Sample.named("project_not_found")))
            .getProjectApiV1ProjectsProjectIdGet(path: .init(projectId: UUID().uuidString))
        #expect(APIError(status: 404, response: try output.notFound.body.json).code == .notFound)
    }

    @Test func operationsDecode() async throws {
        let created = try await plainClient(MockTransport(sample: try Sample.named("operation_created")))
            .appendOperationApiV1ProjectsProjectIdOperationsPost(
                path: .init(projectId: UUID().uuidString),
                body: .json(.init(
                    _type: "photo.adjust_exposure", parameters: .init(), baseSequence: 0,
                    clientOperationId: UUID().uuidString, authorDevice: "iPhone"
                ))
            )
        let operation = try created.created.body.json
        #expect(operation.sequence == 1)
        #expect(operation.authorDevice == "iPhone")
        #expect(operation.parameters.additionalProperties.value["ev"] as? Double == 0.5)

        let list = try await plainClient(MockTransport(sample: try Sample.named("operation_list")))
            .listOperationsApiV1ProjectsProjectIdOperationsGet(path: .init(projectId: UUID().uuidString))
        #expect(try list.ok.body.json.items.count == 1)
    }

    @Test func mediaCreationGivesASignedUploadTarget() async throws {
        let output = try await plainClient(MockTransport(sample: try Sample.named("media_created")))
            .createMediaApiV1MediaPost(body: .json(.init(
                filename: "photo.png", contentType: "image/png", sizeBytes: 1, checksumSha256: String(repeating: "0", count: 64)
            )))
        let created = try output.created.body.json
        #expect(created.media.status == .pendingUpload)
        #expect(created.media.projectId != nil)
        #expect(created.media.width == nil)
        #expect(created.upload.chunkSize == 8 * 1024 * 1024)
        // expires_at has no fractional seconds ("…T12:51:01Z").
        #expect(created.upload.expiresAt > created.media.createdAt)
        let signed = try #require(SignedUploadURL(created.upload.url))
        #expect(signed.mediaID == created.media.id)
        #expect(signed.signature.count == 64)
    }

    @Test func offsetMismatchCarriesReceivedBytes() async throws {
        let received = try #require(try Sample.named("media_chunk_uploaded").json()["received_bytes"] as? Int)
        let output = try await plainClient(MockTransport(sample: try Sample.named("media_offset_mismatch")))
            .uploadContentApiV1MediaMediaIdContentPut(
                path: .init(mediaId: UUID().uuidString), query: .init(expires: "1", signature: "s"),
                headers: .init(contentRange: "bytes 0-1/2"), body: .binary(.init([0, 1]))
            )
        let error = APIError(status: 409, response: try output.conflict.body.json)
        #expect(error.code == .offsetMismatch)
        #expect(error.receivedBytes == received)
    }

    @Test func uploadStatusAndCompletionDecode() async throws {
        let status = try await plainClient(MockTransport(sample: try Sample.named("media_upload_status")))
            .uploadStatusApiV1MediaMediaIdUploadStatusGet(path: .init(mediaId: UUID().uuidString))
        let state = try status.ok.body.json
        #expect(state.upload != nil)
        #expect(state.receivedBytes < state.sizeBytes)

        let completed = try await plainClient(MockTransport(sample: try Sample.named("media_completed")))
            .completeUploadApiV1MediaMediaIdCompletePost(path: .init(mediaId: UUID().uuidString))
        let body = try completed.accepted.body.json
        #expect(body.media.status == .processing)
        #expect(body.media.receivedBytes == body.media.sizeBytes)

        let job = try await plainClient(MockTransport(sample: try Sample.named("job")))
            .getJobApiV1JobsJobIdGet(path: .init(jobId: body.jobId))
        let decoded = try job.ok.body.json
        #expect(decoded.status == .queued)
        #expect(decoded.result == nil)
        #expect(decoded.error == nil)
    }

    @Test func mediaListAndUnsupportedType() async throws {
        let list = try await plainClient(MockTransport(sample: try Sample.named("media_list")))
            .listMediaApiV1MediaGet()
        #expect(try list.ok.body.json.items.count == 1)

        let refused = try await plainClient(MockTransport(sample: try Sample.named("media_unsupported_type")))
            .createMediaApiV1MediaPost(body: .json(.init(
                filename: "a.exe", contentType: "application/x-msdownload", sizeBytes: 1,
                checksumSha256: String(repeating: "0", count: 64)
            )))
        #expect(APIError(status: 415, response: try refused.unsupportedMediaType.body.json).code == .unsupportedMediaType)
    }

    @Test func everySampleIsAnErrorResponseWhenItsStatusIsAnError() throws {
        for entry in try Sample.all() where entry.status >= 400 {
            let body = try Sample.named(entry.name).body
            let decoded = try JSONDecoder().decode(Components.Schemas.ErrorResponse.self, from: body)
            #expect(!decoded.error.code.isEmpty, "\(entry.name)")
        }
    }
}
