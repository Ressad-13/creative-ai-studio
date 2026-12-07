import CreativeAIStudioAPI
import CreativeAIStudioClient
import Foundation
import Testing

/// StudioService's operation log and photo state calls, against responses captured from
/// the real backend (Scripts/capture_samples.py, photo_* samples).
@Suite struct PhotoOperationsTests {
    func service(_ transport: MockTransport) -> StudioService {
        let client = plainClient(transport)
        return StudioService(client: client, publicClient: client, tokens: InMemoryTokenStore())
    }

    @Test func appendSendsTheOperationAndDecodesTheStoredOne() async throws {
        let transport = MockTransport(sample: try Sample.named("photo_adjust_created"))
        let id = UUID().uuidString
        let operation = try await service(transport).appendOperation(
            projectID: "p1", type: "photo.adjust", parameters: Data(#"{"exposure":0.7,"contrast":12}"#.utf8),
            baseSequence: 0, clientOperationID: id, authorDevice: "iPhone"
        )
        #expect(operation.sequence == 1)
        #expect(operation._type == "photo.adjust")
        #expect(operation.parameters.additionalProperties.value["exposure"] as? Double == 0.7)

        let request = try #require(transport.requests.first)
        #expect(request.request.path == "/api/v1/projects/p1/operations")
        let body = try #require(try JSONSerialization.jsonObject(with: request.body ?? Data()) as? [String: Any])
        #expect(body["type"] as? String == "photo.adjust")
        #expect(body["base_sequence"] as? Int == 0)
        #expect(body["client_operation_id"] as? String == id)
        let parameters = try #require(body["parameters"] as? [String: Any])
        #expect(parameters["exposure"] as? Double == 0.7)
        #expect(parameters["contrast"] as? Int == 12)
    }

    @Test func aReplayedOperationIsReturnedLikeACreatedOne() async throws {
        let sample = try Sample.named("photo_crop_created")
        let transport = MockTransport { _ in
            let (created, body) = sample.response
            var response = created
            response.status = .ok  // 200: client_operation_id already stored
            return (response, body)
        }
        let operation = try await service(transport).appendOperation(
            projectID: "p1", type: "photo.crop", parameters: Data("{}".utf8), baseSequence: 1,
            clientOperationID: UUID().uuidString, authorDevice: nil
        )
        #expect(operation.sequence == 2)
    }

    @Test func parametersMustBeAJSONObject() async throws {
        let transport = MockTransport(sample: try Sample.named("photo_adjust_created"))
        await #expect(throws: (any Error).self) {
            _ = try await service(transport).appendOperation(
                projectID: "p1", type: "photo.adjust", parameters: Data("[1]".utf8), baseSequence: 0,
                clientOperationID: UUID().uuidString, authorDevice: nil
            )
        }
        #expect(transport.requests.isEmpty)
    }

    @Test func operationErrorsCarryTheirDetails() async throws {
        func failure(_ name: String) async throws -> APIError {
            do {
                _ = try await service(MockTransport(sample: try Sample.named(name))).appendOperation(
                    projectID: "p1", type: "photo.adjust", parameters: Data("{}".utf8), baseSequence: 0,
                    clientOperationID: UUID().uuidString, authorDevice: nil
                )
            } catch let error as APIError {
                return error
            }
            Issue.record("\(name) should fail")
            return APIError(status: 0, code: "none", message: "")
        }
        let conflict = try await failure("photo_sequence_conflict")
        #expect(conflict.code == .sequenceConflict)
        #expect(conflict.headSequence == 4)

        let invalid = try await failure("photo_invalid_parameters")
        #expect(invalid.code == .invalidOperationParameters)
        #expect(invalid.details.first?.location == ["body", "parameters", "exposure"])

        #expect(try await failure("photo_source_media_not_ready").code == .mediaNotReady)
    }

    @Test func undoAndRedoSendARevertRequest() async throws {
        let transport = MockTransport(sample: try Sample.named("photo_undo_created"))
        let undo = try await service(transport).undoOperation(
            projectID: "p1", baseSequence: 4, clientOperationID: "c1", authorDevice: nil
        )
        #expect(undo._type == "history.revert")
        #expect(undo.parameters.additionalProperties.value["to_sequence"] as? Int == 3)
        let request = try #require(transport.requests.first)
        #expect(request.request.path == "/api/v1/projects/p1/operations/undo")
        let body = try #require(try JSONSerialization.jsonObject(with: request.body ?? Data()) as? [String: Any])
        #expect(body["base_sequence"] as? Int == 4)
        #expect(body["client_operation_id"] as? String == "c1")

        let redo = try await service(MockTransport(sample: try Sample.named("photo_redo_created"))).redoOperation(
            projectID: "p1", baseSequence: 5, clientOperationID: "c2", authorDevice: nil
        )
        #expect(redo.sequence == 6)

        await #expect(throws: APIError.self) {
            _ = try await service(MockTransport(sample: try Sample.named("photo_nothing_to_undo"))).undoOperation(
                projectID: "p1", baseSequence: 0, clientOperationID: "c3", authorDevice: nil
            )
        }
        do {
            _ = try await service(MockTransport(sample: try Sample.named("photo_nothing_to_redo"))).redoOperation(
                projectID: "p1", baseSequence: 6, clientOperationID: "c4", authorDevice: nil
            )
            Issue.record("redo should fail")
        } catch let error as APIError {
            #expect(error.code == .nothingToRedo)
        }
    }

    @Test func photoStateDecodes() async throws {
        let state = try await service(MockTransport(sample: try Sample.named("photo_state"))).photoState(projectID: "p1")
        #expect(state.schemaVersion == 1)
        #expect(state.headSequence == 4)
        #expect(state.sourceMediaId == nil)
        #expect(state.adjust.exposure == 0.7)
        #expect(state.adjust.contrast == 12)
        #expect(state.crop.aspectRatio == "4:3")
        #expect(state.rotation.quarterTurns == 1)
        #expect(state.rotation.angle == -2.5)
        #expect(state.flip.horizontal)
        #expect(state.appliedSequences == [1, 2, 3, 4])

        let afterUndo = try await service(MockTransport(sample: try Sample.named("photo_state_after_undo")))
            .photoState(projectID: "p1")
        #expect(afterUndo.flip.horizontal == false)
        #expect(afterUndo.appliedSequences == [1, 2, 3])

        do {
            _ = try await service(MockTransport(sample: try Sample.named("photo_state_not_a_photo_project")))
                .photoState(projectID: "p2")
            Issue.record("a mixed project has no photo state")
        } catch let error as APIError {
            #expect(error.code == .notAPhotoProject)
            #expect(error.status == 409)
        }
    }
}
