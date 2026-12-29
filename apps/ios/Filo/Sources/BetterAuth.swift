import Foundation
import SwiftUI
import Security

@MainActor final class BetterAuth: ObservableObject {
    static let shared = BetterAuth()
    @Published private(set) var token: String?
    @Published var statusMessage: String?
    @Published var errorMessage: String?
    @Published private(set) var isSubmitting = false
    private init() { token = KeychainToken.get(); statusMessage = nil; errorMessage = nil }
    // Ends the session on the server as well, so the token stops working even
    // if it was copied. Local sign-out never waits for the network.
    func signOut(notice: String? = nil) {
        if let current = token { revoke(current) }
        token = nil
        KeychainToken.remove()
        statusMessage = notice
        errorMessage = nil
    }

    // The API answered 401 for this token: the session expired or was revoked.
    // A token issued meanwhile by a new sign-in is kept.
    func sessionRejected(_ rejected: String) {
        guard token == rejected else { return }
        token = nil
        KeychainToken.remove()
        errorMessage = L10n.string("サインインが必要です。")
    }

    private func revoke(_ value: String) {
        var request = URLRequest(url: endpoint("api/auth/sign-out"))
        request.httpMethod = "POST"
        request.setValue("Bearer \(value)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data("{}".utf8)
        Task.detached { _ = try? await URLSession.shared.data(for: request) }
    }
    // The reset finishes on the Web /reset-password page. A custom URL scheme
    // could be claimed by another app and intercept the reset token.
    func sendPasswordReset(email: String) async throws {
        isSubmitting = true
        defer { isSubmitting = false }
        var request = URLRequest(url: endpoint("api/auth/request-password-reset"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "email": email.trimmingCharacters(in: .whitespacesAndNewlines),
            "redirectTo": AppConfig.webBaseURL.appendingPathComponent("reset-password").absoluteString,
        ])
        let (_, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
    }
    func authenticate(email: String, password: String, signUp: Bool) async throws {
        isSubmitting = true
        defer { isSubmitting = false }
        var request = URLRequest(url: endpoint("api/auth/\(signUp ? "sign-up" : "sign-in")/email"))
        request.httpMethod = "POST"; request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let email = email.trimmingCharacters(in: .whitespacesAndNewlines)
        request.httpBody = try JSONSerialization.data(withJSONObject: ["email": email, "password": password, "name": email.split(separator: "@").first.map(String.init) ?? "Filo user"])
        let (_, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw URLError(.userAuthenticationRequired) }
        guard let value = http.value(forHTTPHeaderField: "set-auth-token"), !value.isEmpty else { throw URLError(.userAuthenticationRequired) }
        token = value; KeychainToken.set(value)
        statusMessage = nil; errorMessage = nil
    }

    private func endpoint(_ path: String) -> URL {
        AppConfig.apiBaseURL.appendingPathComponent(path)
    }
}

private enum KeychainToken {
    static let service = "com.filo.app.better-auth"

    private static let item: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
    ]

    static func get() -> String? {
        var query = item
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func set(_ value: String) {
        remove()
        var attributes = item
        attributes[kSecValueData as String] = Data(value.utf8)
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(attributes as CFDictionary, nil)
    }

    static func remove() {
        SecItemDelete(item as CFDictionary)
    }
}

struct BetterAuthView: View {
    @EnvironmentObject private var auth: BetterAuth
    @State private var email = ""
    @State private var password = ""
    @State private var signUp = false
    @State private var error: String?
    @FocusState private var focusedField: AuthFocusField?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .largeTitle) private var brandSize: CGFloat = 34
    @ScaledMetric(relativeTo: .title) private var titleSize: CGFloat = 30

    private func submit() {
        guard !auth.isSubmitting else { return }
        error = nil
        auth.statusMessage = nil
        auth.errorMessage = nil
        // The same check, in the same words, as Android.
        guard !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, password.count >= 8 else {
            error = L10n.string("メールアドレスと8文字以上のパスワードが必要です")
            return
        }
        Task {
            do {
                try await auth.authenticate(email: email, password: password, signUp: signUp)
            } catch {
                self.error = authErrorMessage(error, fallback: "認証に失敗しました")
            }
        }
    }

    // A request that never got an answer says nothing about the credentials.
    private func authErrorMessage(_ error: Error, fallback: String) -> String {
        guard let code = (error as? URLError)?.code, code != .userAuthenticationRequired, code != .badServerResponse else {
            return L10n.string(fallback)
        }
        return ErrorMessages.message(for: "network_error")
    }

    var body: some View {
        ZStack {
            AuthBackdrop()
            ScrollView {
                VStack(spacing: 24) {
                    AuthBrandMark()
                    VStack(spacing: 8) {
                        Text("Filo")
                            .font(.system(size: brandSize, weight: .bold, design: .rounded))
                            .tracking(-1)
                        Text(L10n.string("リーディングリスト"))
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(FiloPalette.muted)
                            .textCase(.uppercase)
                            .tracking(1.4)
                    }

                    VStack(alignment: .leading, spacing: 18) {
                        VStack(alignment: .leading, spacing: 8) {
                            Text(L10n.string(signUp ? "アカウント作成" : "サインイン"))
                                .font(.system(size: titleSize, weight: .bold, design: .rounded))
                                .tracking(-0.7)
                                .accessibilityAddTraits(.isHeader)
                            Text(L10n.string("RSSで集めた記事を、翻訳して読み、聴く。"))
                                .font(.subheadline)
                                .foregroundStyle(FiloPalette.muted)
                                .fixedSize(horizontal: false, vertical: true)
                        }

                        VStack(spacing: 14) {
                            AuthInputField(label: L10n.string("メールアドレス"), icon: "envelope") {
                                TextField(L10n.string("メールアドレス"), text: $email)
                                    .accessibilityLabel(L10n.string("メールアドレス"))
                                    .textInputAutocapitalization(.never)
                                    .keyboardType(.emailAddress)
                                    .textContentType(.username)
                                    .autocorrectionDisabled()
                                    .submitLabel(.next)
                                    .focused($focusedField, equals: .email)
                                    .onSubmit { focusedField = .password }
                            }
                            AuthInputField(label: L10n.string("パスワード"), icon: "lock") {
                                SecureField(L10n.string("パスワード"), text: $password)
                                    .accessibilityLabel(L10n.string("パスワード"))
                                    .textContentType(signUp ? .newPassword : .password)
                                    .submitLabel(.go)
                                    .focused($focusedField, equals: .password)
                                    .onSubmit(submit)
                            }
                            if signUp {
                                Text(L10n.string("8文字以上のパスワード"))
                                    .font(.caption)
                                    .foregroundStyle(FiloPalette.muted)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }

                        if let message = auth.statusMessage {
                            AuthMessage(message: message, tint: FiloPalette.ok, fill: FiloPalette.ok.opacity(0.12))
                        }
                        if let error {
                            AuthMessage(message: error, tint: FiloPalette.danger, fill: FiloPalette.dangerBackground)
                        }
                        if let message = auth.errorMessage {
                            AuthMessage(message: message, tint: FiloPalette.danger, fill: FiloPalette.dangerBackground)
                        }

                        Button(action: submit) {
                            HStack {
                                Text(L10n.string(signUp ? "アカウント作成" : "サインイン"))
                                Spacer()
                                if auth.isSubmitting {
                                    ProgressView().tint(FiloPalette.onPrimary)
                                } else {
                                    Image(systemName: "arrow.up.right")
                                        .font(.subheadline.weight(.bold))
                                        .accessibilityHidden(true)
                                }
                            }
                            .font(.headline)
                            .foregroundStyle(FiloPalette.onPrimary)
                            .padding(.horizontal, 18)
                            .frame(maxWidth: .infinity, minHeight: 54)
                            .background(
                                LinearGradient(
                                    colors: [FiloPalette.primary, Color(hex: 0x7658E8)],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing,
                                )
                            )
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .shadow(color: FiloPalette.accent.opacity(0.24), radius: 14, y: 8)
                        }
                        .disabled(auth.isSubmitting)
                        .opacity(auth.isSubmitting ? 0.65 : 1)

                        if !signUp {
                            Button(L10n.string("パスワードを忘れた場合")) {
                                Task {
                                    do {
                                        try await auth.sendPasswordReset(email: email)
                                        self.error = nil
                                        auth.statusMessage = L10n.string("パスワードリセットメールを送信しました")
                                    } catch {
                                        self.error = authErrorMessage(error, fallback: "メールを送信できませんでした")
                                    }
                                }
                            }
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(FiloPalette.accent)
                            .buttonStyle(AuthLinkStyle())
                            .frame(maxWidth: .infinity, alignment: .center)
                        }

                        HStack(spacing: 5) {
                            Text(L10n.string(signUp ? "すでにアカウントをお持ちですか？" : "はじめてご利用ですか？"))
                                .foregroundStyle(FiloPalette.muted)
                            Button(L10n.string(signUp ? "サインインへ" : "アカウントを作成")) {
                                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) {
                                    signUp.toggle()
                                    error = nil
                                    focusedField = nil
                                }
                            }
                            .fontWeight(.semibold)
                            .foregroundStyle(FiloPalette.accent)
                            .buttonStyle(AuthLinkStyle())
                        }
                        .font(.subheadline)
                        .frame(maxWidth: .infinity, alignment: .center)
                    }
                    .padding(24)
                    .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 28, style: .continuous)
                            .stroke(FiloPalette.border.opacity(0.65), lineWidth: 1)
                    )
                    .shadow(color: Color.black.opacity(0.10), radius: 26, y: 14)
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 34)
                .frame(maxWidth: 520)
                .frame(maxWidth: .infinity)
            }
        }
    }
}

// A text link as tall as a finger (44pt).
private struct AuthLinkStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}

private enum AuthFocusField: Hashable {
    case email
    case password
}

private struct AuthBackdrop: View {
    var body: some View {
        ZStack {
            FiloPalette.background.ignoresSafeArea()
            Circle()
                .fill(LinearGradient(colors: [FiloPalette.accent.opacity(0.30), Color(hex: 0x7658E8).opacity(0.10)], startPoint: .topLeading, endPoint: .bottomTrailing))
                .frame(width: 330, height: 330)
                .blur(radius: 10)
                .offset(x: 150, y: -310)
            Circle()
                .fill(Color(hex: 0xFF4DB8).opacity(0.12))
                .frame(width: 260, height: 260)
                .blur(radius: 12)
                .offset(x: -170, y: 330)
        }
    }
}

private struct AuthBrandMark: View {
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .fill(LinearGradient(colors: [Color(hex: 0x4FC3FF), Color(hex: 0x7C5CFF), Color(hex: 0xFF4DB8)], startPoint: .topLeading, endPoint: .bottomTrailing))
            Image(systemName: "bookmark.fill")
                .font(.system(size: 28, weight: .bold))
                .foregroundStyle(.white)
        }
        .frame(width: 72, height: 72)
        .accessibilityHidden(true)
        .shadow(color: FiloPalette.accent.opacity(0.25), radius: 16, y: 8)
    }
}

private struct AuthInputField<Content: View>: View {
    let label: String
    let icon: String
    @ViewBuilder let content: Content

    init(label: String, icon: String, @ViewBuilder content: () -> Content) {
        self.label = label
        self.icon = icon
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label)
                .font(.caption.weight(.semibold))
                .foregroundStyle(FiloPalette.text)
                // The field says it itself.
                .accessibilityHidden(true)
            HStack(spacing: 10) {
                Image(systemName: icon)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(FiloPalette.muted)
                    .frame(minWidth: 20)
                    .accessibilityHidden(true)
                content
                    .font(.body)
                    .foregroundStyle(FiloPalette.text)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 52)
            .background(FiloPalette.background.opacity(0.72), in: RoundedRectangle(cornerRadius: 15, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 15, style: .continuous).stroke(FiloPalette.control, lineWidth: 1))
        }
    }
}

private struct AuthMessage: View {
    let message: String
    let tint: Color
    let fill: Color

    var body: some View {
        Text(message)
            .font(.caption)
            .foregroundStyle(tint)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .announces(message)
    }
}
