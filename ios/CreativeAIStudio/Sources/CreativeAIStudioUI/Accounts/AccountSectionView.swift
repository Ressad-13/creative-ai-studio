// NOT COMPILED ON LINUX (SwiftUI): skeleton, never built. The models are tested on Linux.
#if canImport(SwiftUI)
import CreativeAIStudioCore
import SwiftUI

/// Account section: account, e-mail verification, settings, sign-out; handles the
/// e-mail links (verify, reset) opened while signed in.
struct AccountSectionView: View {
    let settings: SettingsModel
    let session: SessionModel
    @State var recovery: AccountRecoveryModel
    @Bindable var navigation: NavigationModel

    var body: some View {
        NavigationStack {
            Form {
                if let account = session.account {
                    Section("Account") {
                        LabeledContent("Name", value: account.displayName)
                        LabeledContent("E-mail", value: account.email)
                        if !account.emailVerified {
                            Button("Send the confirmation e-mail again") { Task { await recovery.resendVerificationEmail() } }
                                .frame(minHeight: 44)
                        }
                    }
                }
                RecoveryStatus(recovery: recovery)
                NavigationLink("Server and device") { SettingsForm(model: settings, onSaved: {}) }
                Button("Sign out", role: .destructive) { Task { await session.signOut() } }
                    .frame(minHeight: 44)
            }
            .navigationTitle("Account")
            .task(id: navigation.accountAction) { await handleLink() }
            .sheet(item: resetBinding) { token in PasswordResetSheet(recovery: recovery, token: token.value) }
        }
    }

    private var resetBinding: Binding<TokenItem?> {
        Binding(
            get: { if case .resetPassword(let t) = navigation.accountAction { TokenItem(value: t) } else { nil } },
            set: { if $0 == nil { navigation.accountAction = nil } }
        )
    }

    private func handleLink() async {
        guard case .verifyEmail(let token) = navigation.accountAction else { return }
        navigation.accountAction = nil
        await recovery.confirmEmail(token: token)
        await session.reloadAccount()
    }
}

struct TokenItem: Identifiable {
    var id: String { value }
    let value: String
}

struct RecoveryStatus: View {
    let recovery: AccountRecoveryModel

    var body: some View {
        if let done = recovery.outcomeMessage { Text(done.text).foregroundStyle(StudioTheme.success) }
        MessageBanner(message: recovery.message) { recovery.message = nil }
    }
}

/// New password from a reset link (signed in or not).
struct PasswordResetSheet: View {
    let recovery: AccountRecoveryModel
    @State private var form: PasswordResetForm
    @Environment(\.dismiss) private var dismiss

    init(recovery: AccountRecoveryModel, token: String) {
        self.recovery = recovery
        _form = State(initialValue: PasswordResetForm(token: token))
    }

    var body: some View {
        NavigationStack {
            Form {
                SecureField("New password (10 characters or more)", text: $form.newPassword).textContentType(.newPassword)
                SecureField("Repeat the new password", text: $form.confirmation).textContentType(.newPassword)
                Button("Change password") {
                    Task {
                        await recovery.confirmPasswordReset(form)
                        if recovery.outcome == .passwordChanged { dismiss() }
                    }
                }
                .disabled(!form.isValid || recovery.isWorking)
                RecoveryStatus(recovery: recovery)
            }
            .navigationTitle("New password")
        }
    }
}
#endif
