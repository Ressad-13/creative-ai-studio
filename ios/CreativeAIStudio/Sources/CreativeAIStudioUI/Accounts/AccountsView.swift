#if canImport(SwiftUI)
import CreativeAIStudioCore
import SwiftUI

/// Sign-in and sign-up (Accounts feature).
struct AccountsView: View {
    let session: SessionModel
    @State var recovery: AccountRecoveryModel
    @Bindable var navigation: NavigationModel
    @State private var resetEmail = ""
    @State private var creatingAccount = false
    @State private var signIn = SignInForm()
    @State private var signUp = SignUpForm()

    var body: some View {
        NavigationStack {
            Form {
                Picker("Mode", selection: $creatingAccount) {
                    Text("Sign in").tag(false)
                    Text("Create account").tag(true)
                }
                .pickerStyle(.segmented)

                if creatingAccount {
                    Section {
                        TextField("Name (optional)", text: $signUp.displayName)
                            .textContentType(.name)
                        TextField("Email", text: $signUp.email)
                            .textContentType(.emailAddress).keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                        SecureField("Password (10 characters or more)", text: $signUp.password)
                            .textContentType(.newPassword)
                    }
                    Button("Create account") { Task { await session.signUp(signUp) } }
                        .disabled(!signUp.isValid || session.isWorking)
                } else {
                    Section {
                        TextField("Email", text: $signIn.email)
                            .textContentType(.username).keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                        SecureField("Password", text: $signIn.password)
                            .textContentType(.password)
                    }
                    Button("Sign in") { Task { await session.signIn(signIn) } }
                        .disabled(!signIn.isValid || session.isWorking)
                    Section("Forgot your password?") {
                        TextField("Email", text: $resetEmail)
                            .textContentType(.emailAddress).keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                        Button("Send a reset link") { Task { await recovery.requestPasswordReset(email: resetEmail) } }
                            .disabled(recovery.isWorking)
                    }
                    RecoveryStatus(recovery: recovery)
                }
                MessageBanner(message: session.message) { session.message = nil }
            }
            .navigationTitle("Creative AI Studio")
            .overlay { if session.isWorking { ProgressView() } }
            .sheet(item: resetBinding) { token in PasswordResetSheet(recovery: recovery, token: token.value) }
            .task(id: navigation.accountAction) {
                // A verification link opened while signed out: confirm it anyway.
                guard case .verifyEmail(let token) = navigation.accountAction else { return }
                navigation.accountAction = nil
                await recovery.confirmEmail(token: token)
            }
        }
    }
}
extension AccountsView {
    private var resetBinding: Binding<TokenItem?> {
        Binding(
            get: { if case .resetPassword(let t) = navigation.accountAction { TokenItem(value: t) } else { nil } },
            set: { if $0 == nil { navigation.accountAction = nil } }
        )
    }
}
#endif
