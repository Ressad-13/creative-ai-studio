import CreativeAIStudioAPI
import CreativeAIStudioClient
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

@Suite struct ErrorMappingTests {
    @Test func undocumentedResponseWithAnErrorBodyKeepsItsCode() async throws {
        let payload = UndocumentedPayload(
            headerFields: [.contentType: "application/json"],
            body: HTTPBody(#"{"error":{"code":"request_too_large","message":"Too large."}}"#)
        )
        let error = await APIError(status: 413, payload: payload)
        #expect(error.code == .requestTooLarge)
        #expect(error.message == "Too large.")
    }

    @Test func undocumentedResponseWithoutBodyDerivesTheCodeFromTheStatus() async {
        #expect(await APIError(status: 429, payload: .init()).code == .tooManyRequests)
        #expect(await APIError(status: 503, payload: .init()).code == .internalError)
        #expect(await APIError(status: 418, payload: .init()).code == APIErrorCode(rawValue: "http_418"))
    }

    @Test func unknownCodesArePreserved() throws {
        let response = try JSONDecoder().decode(
            Components.Schemas.ErrorResponse.self,
            from: Data(#"{"error":{"code":"brand_new_code","message":"m","current_version":"7"}}"#.utf8)
        )
        let error = APIError(status: 409, response: response)
        #expect(error.code.rawValue == "brand_new_code")
        #expect(error.currentVersion == 7)
    }

    @Test func dateTranscoderAcceptsBothForms() throws {
        let transcoder = RFC3339DateTranscoder()
        let withFraction = try transcoder.decode("2026-12-07T12:36:01.463957Z")
        let without = try transcoder.decode("2026-12-07T12:36:01Z")
        #expect(abs(withFraction.timeIntervalSince(without) - 0.463957) < 0.001)
        #expect(throws: DecodingError.self) { try transcoder.decode("07/12/2026") }
        #expect(try transcoder.decode(transcoder.encode(without)) == without)
    }

    @Test func sha256MatchesTheNISTVectors() {
        #expect(SHA256Hasher.hex(of: Data()) == "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
        #expect(SHA256Hasher.hex(of: Data("abc".utf8)) == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        let long = Data("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq".utf8)
        #expect(SHA256Hasher.hex(of: long) == "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1")
        var streamed = SHA256Hasher()
        for byte in long { streamed.update(Data([byte])) }
        #expect(streamed.finalizeHex() == SHA256Hasher.hex(of: long))
        let million = Data(repeating: UInt8(ascii: "a"), count: 1_000_000)
        #expect(SHA256Hasher.hex(of: million) == "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0")
    }
}
