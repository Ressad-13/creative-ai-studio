#if canImport(SwiftUI)
import CreativeAIStudioCore
import SwiftUI

/// Server address, device name and sign-out.
struct SettingsView: View {
    let settings: SettingsModel
    let session: SessionModel

    var body: some View {
        NavigationStack {
            SettingsForm(model: settings, onSaved: {})
                .safeAreaInset(edge: .bottom) {
                    VStack {
                        if let account = session.account { Text(account.email).foregroundStyle(.secondary) }
                        Button("Sign out", role: .destructive) { Task { await session.signOut() } }
                            .frame(minHeight: 44)
                    }
                }
        }
    }
}

struct SettingsForm: View {
    @Bindable var model: SettingsModel
    let onSaved: () -> Void

    var body: some View {
        Form {
            Section {
                TextField("https://studio.example.org", text: $model.settings.serverURL)
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            } header: {
                Text("Server")
            } footer: {
                if let message = model.message { Text(message.text).foregroundStyle(StudioTheme.danger) }
            }
            Section("This device") {
                TextField("Device name", text: $model.settings.deviceName)
                Stepper(
                    "Refresh every \(model.settings.refreshIntervalSeconds) s",
                    value: $model.settings.refreshIntervalSeconds, in: 15...3600, step: 15
                )
            }
            Button("Save") { if model.save() { onSaved() } }
        }
        .navigationTitle("Settings")
    }
}
#endif
