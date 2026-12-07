import Foundation

/// Sign-in form; mirrors the server limits (SignIn schema) to fail early.
public struct SignInForm: Equatable, Sendable {
    public var email = ""
    public var password = ""

    public init(email: String = "", password: String = "") {
        self.email = email
        self.password = password
    }

    public var normalizedEmail: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }

    public var isValid: Bool {
        EmailFormat.looksValid(normalizedEmail) && !password.isEmpty && password.count <= 1024
    }
}

/// Sign-up form; mirrors AccountCreate (password 10 to 128 characters, name <= 100).
public struct SignUpForm: Equatable, Sendable {
    public var email = ""
    public var password = ""
    public var displayName = ""

    public init(email: String = "", password: String = "", displayName: String = "") {
        self.email = email
        self.password = password
        self.displayName = displayName
    }

    public var normalizedEmail: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }

    public enum Problem: String, Sendable {
        case email, passwordTooShort, passwordTooLong, displayNameTooLong
    }

    public var problems: [Problem] {
        var result: [Problem] = []
        if !EmailFormat.looksValid(normalizedEmail) { result.append(.email) }
        if password.count < 10 { result.append(.passwordTooShort) }
        if password.count > 128 { result.append(.passwordTooLong) }
        if displayName.count > 100 { result.append(.displayNameTooLong) }
        return result
    }

    public var isValid: Bool { problems.isEmpty }
}

enum EmailFormat {
    /// A light local check; the server decides (it normalizes and validates the address).
    static func looksValid(_ email: String) -> Bool {
        let parts = email.split(separator: "@", omittingEmptySubsequences: false)
        return email.count <= 320 && parts.count == 2 && !parts[0].isEmpty && parts[1].contains(".")
            && !parts[1].hasPrefix(".") && !parts[1].hasSuffix(".") && !email.contains(" ")
    }
}
