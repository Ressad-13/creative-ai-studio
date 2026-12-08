import CreativeAIStudioClient
import Foundation
import Observation

/// Sign-in state of the application (Accounts feature).
@Observable @MainActor
public final class SessionModel {
    public enum State: Equatable {
        case unknown
        case signedOut
        case signedIn(Account)
    }

    public private(set) var state: State = .unknown
    public private(set) var isWorking = false
    public var message: UserMessage?

    private let accounts: any AccountsService
    private let tokens: any TokenStore

    public init(accounts: any AccountsService, tokens: any TokenStore) {
        self.accounts = accounts
        self.tokens = tokens
    }

    public var account: Account? {
        if case .signedIn(let account) = state { return account }
        return nil
    }

    /// At launch: restores the session from the stored tokens (the middleware refreshes
    /// an expired access token once).
    public func restore() async {
        guard await tokens.load() != nil else {
            state = .signedOut
            return
        }
        do {
            state = .signedIn(try await accounts.currentAccount())
        } catch let error as APIError where error.status == 401 {
            try? await tokens.clear()
            state = .signedOut
        } catch {
            // Offline: keep the tokens, show the sign-in screen with a message.
            message = UserMessage.from(error)
            state = .signedOut
        }
    }

    public func signIn(_ form: SignInForm) async {
        guard form.isValid else { return }
        await run { try await self.accounts.signIn(email: form.normalizedEmail, password: form.password) }
    }

    public func signUp(_ form: SignUpForm) async {
        guard form.isValid else { return }
        await run {
            try await self.accounts.signUp(
                email: form.normalizedEmail, password: form.password, displayName: form.displayName
            )
        }
    }

    public func signOut() async {
        isWorking = true
        defer { isWorking = false }
        try? await accounts.signOut()  // tokens are cleared even when offline
        state = .signedOut
    }

    /// Reloads the account (after an e-mail confirmation: email_verified changes).
    public func reloadAccount() async {
        guard case .signedIn = state else { return }
        do {
            state = .signedIn(try await accounts.currentAccount())
        } catch let error as APIError where error.status == 401 {
            state = .signedOut  // the middleware could not refresh the session
        } catch {
            message = UserMessage.from(error)
        }
    }

    /// Called by the authentication middleware when the refresh token was refused.
    public func sessionExpired() {
        state = .signedOut
        message = UserMessage(key: "error.session_expired", text: "Your session has ended. Sign in again.")
    }

    private func run(_ operation: @escaping @MainActor () async throws -> Account) async {
        isWorking = true
        message = nil
        defer { isWorking = false }
        do {
            state = .signedIn(try await operation())
        } catch {
            message = UserMessage.from(error)
        }
    }
}
