#if canImport(SwiftUI)
import CreativeAIStudioCore
import SwiftUI

/// Colors aligned with the web application's tokens (src/app/globals.css). The app
/// follows the system appearance; native controls keep their iOS look.
public enum StudioTheme {
    public static let accent = Color(red: 0x8B / 255, green: 0x7C / 255, blue: 0xFF / 255)
    public static let danger = Color(red: 0xF2 / 255, green: 0x55 / 255, blue: 0x5A / 255)
    public static let success = Color(red: 0x3D / 255, green: 0xD6 / 255, blue: 0x8C / 255)
}

/// A dismissible error banner bound to a model's message.
struct MessageBanner: View {
    let message: UserMessage?
    let dismiss: () -> Void

    var body: some View {
        if let message {
            HStack(alignment: .top) {
                Image(systemName: "exclamationmark.triangle")
                    .accessibilityHidden(true)
                Text(message.text)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button("Dismiss", systemImage: "xmark", action: dismiss)
                    .labelStyle(.iconOnly)
                    .frame(minWidth: 44, minHeight: 44)
            }
            .padding(.horizontal)
            .foregroundStyle(StudioTheme.danger)
            .accessibilityElement(children: .combine)
        }
    }
}
#endif
