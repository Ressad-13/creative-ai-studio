import CreativeAIStudioClient
import Foundation
import Observation

/// New password form of a reset link; mirrors PasswordResetConfirm (10 to 128 characters).
public struct PasswordResetForm: Equatable, Sendable {
    public var token: String
    public var newPassword = ""
    public var confirmation = ""

    public init(token: String, newPassword: String = "", confirmation: String = "") {
        self.token = token
        self.newPassword = newPassword
        self.confirmation = confirmation
    }

    public enum Problem: String, Sendable {
        case invalidToken, passwordTooShort, passwordTooLong, mismatch
    }

    public var problems: [Problem] {
        var result: [Problem] = []
        if !(1...256).contains(token.count) { result.append(.invalidToken) }
        if newPassword.count < 10 { result.append(.passwordTooShort) }
        if newPassword.count > 128 { result.append(.passwordTooLong) }
        if newPassword != confirmation { result.append(.mismatch) }
        return result
    }

    public var isValid: Bool { problems.isEmpty }
}

/// Password reset (request and confirmation) and e-mail verification (resend and
/// confirmation from the e-mail link). The server never says whether an address has an
/// account: a reset request always ends with the same "check your e-mail" message.
@Observable @MainActor
public final class AccountRecoveryModel {
    public enum Outcome: Equatable, Sendable {
        case resetEmailSent
        case passwordChanged
        case verificationEmailSent
        case emailVerified
    }

    public private(set) var isWorking = false
    public private(set) var outcome: Outcome?
    public var message: UserMessage?

    private let service: any AccountRecoveryService

    public init(service: any AccountRecoveryService) {
        self.service = service
    }

    public var outcomeMessage: UserMessage? {
        switch outcome {
        case .resetEmailSent:
            UserMessage(key: "account.reset_sent", text: "If an account uses this address, an e-mail with a reset link is on its way.")
        case .passwordChanged:
            UserMessage(key: "account.password_changed", text: "Your password has been changed. Sign in with the new one.")
        case .verificationEmailSent:
            UserMessage(key: "account.verification_sent", text: "A new confirmation e-mail is on its way.")
        case .emailVerified:
            UserMessage(key: "account.email_verified", text: "Your e-mail address is confirmed.")
        case nil:
            nil
        }
    }

    public func requestPasswordReset(email: String) async {
        let email = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard EmailFormat.looksValid(email) else {
            message = UserMessage(key: "account.email_invalid", text: "Enter a valid e-mail address.")
            return
        }
        await run(.resetEmailSent) { try await self.service.requestPasswordReset(email: email) }
    }

    public func confirmPasswordReset(_ form: PasswordResetForm) async {
        guard form.isValid else {
            message = form.problems.contains(.mismatch)
                ? UserMessage(key: "account.password_mismatch", text: "The two passwords are different.")
                : UserMessage(key: "account.password_length", text: "A password has 10 to 128 characters.")
            return
        }
        await run(.passwordChanged) {
            try await self.service.confirmPasswordReset(token: form.token, newPassword: form.newPassword)
        }
    }

    public func resendVerificationEmail() async {
        await run(.verificationEmailSent) { try await self.service.resendVerificationEmail() }
    }

    public func confirmEmail(token: String) async {
        guard (1...256).contains(token.count) else {
            message = UserMessage.from(APIError(status: 400, code: .invalidToken, message: ""))
            return
        }
        await run(.emailVerified) { try await self.service.confirmEmail(token: token) }
    }

    private func run(_ success: Outcome, _ work: @escaping @MainActor () async throws -> Void) async {
        isWorking = true
        message = nil
        outcome = nil
        defer { isWorking = false }
        do {
            try await work()
            outcome = success
        } catch {
            message = UserMessage.from(error)
        }
    }
}
