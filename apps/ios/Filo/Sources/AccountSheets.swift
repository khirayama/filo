import SwiftUI

enum AccountSheet: String, Identifiable {
    case email, password, delete
    var id: Self { self }
}

struct EmailChangeSheet: View {
    @State private var newEmail = ""
    @State private var password = ""

    var body: some View {
        AccountForm(
            title: "メールアドレスを変更",
            message: "新しいアドレスに確認メールを送信します。リンクを開くまでメールアドレスは変わりません。",
            submitLabel: "確認メールを送信",
            busyLabel: "送信中…",
            doneMessage: "確認メールを送信しました。メール内のリンクを開くと変更が完了します。",
            canSubmit: !trimmedEmail.isEmpty && !password.isEmpty,
            onSubmit: { try await APIClient.shared.changeEmail(newEmail: trimmedEmail, password: password) },
        ) {
            FiloField(label: "新しいメールアドレス") {
                FiloTextField(placeholder: "", text: $newEmail, keyboard: .emailAddress, focusesOnAppear: true)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .textContentType(.emailAddress)
            }
            PasswordField(label: "現在のパスワード", text: $password)
        }
    }

    private var trimmedEmail: String { newEmail.trimmingCharacters(in: .whitespacesAndNewlines) }
}

struct PasswordChangeSheet: View {
    @State private var current = ""
    @State private var password = ""
    @State private var confirmation = ""

    private static let minLength = 8

    var body: some View {
        AccountForm(
            title: "パスワードを変更",
            message: "変更すると、この端末以外からはサインアウトされます。",
            submitLabel: "変更する",
            busyLabel: "変更中…",
            doneMessage: "パスワードを変更しました。",
            canSubmit: !current.isEmpty && !password.isEmpty && !confirmation.isEmpty,
            validate: {
                if password.count < Self.minLength { return "パスワードは8文字以上で入力してください。" }
                return password == confirmation ? nil : "パスワードが一致しません。"
            },
            onSubmit: { try await APIClient.shared.changePassword(current: current, new: password) },
        ) {
            PasswordField(label: "現在のパスワード", focusesOnAppear: true, text: $current)
            PasswordField(label: "新しいパスワード", hint: "8文字以上のパスワード", isNew: true, text: $password)
            PasswordField(label: "新しいパスワード（確認）", isNew: true, text: $confirmation)
        }
    }
}

struct AccountDeletionSheet: View {
    let onAccepted: (DeletionAccepted) -> Void

    @State private var password = ""

    var body: some View {
        AccountForm(
            title: "アカウントを削除しますか？",
            message: "この操作は取り消せません。確認のため、現在のパスワードを入力してください。",
            submitLabel: "削除する",
            busyLabel: "削除中…",
            danger: true,
            canSubmit: !password.isEmpty,
            onSubmit: { onAccepted(try await APIClient.shared.deleteAccount(password: password)) },
        ) {
            PasswordField(label: "現在のパスワード", focusesOnAppear: true, text: $password)
        }
    }
}

private struct PasswordField: View {
    let label: String
    var hint: String?
    var isNew = false
    var focusesOnAppear = false
    @Binding var text: String

    var body: some View {
        FiloField(label: label, hint: hint) {
            FiloTextField(placeholder: "", text: $text, isSecure: true, focusesOnAppear: focusesOnAppear)
                .textContentType(isNew ? .newPassword : .password)
        }
    }
}

// A form that stays open until the server has answered. It shows `doneMessage`
// in place of the form, or leaves closing to `onSubmit`.
private struct AccountForm<Fields: View>: View {
    let title: String
    let message: String
    let submitLabel: String
    let busyLabel: String
    var doneMessage: String?
    var danger = false
    let canSubmit: Bool
    var validate: () -> String? = { nil }
    let onSubmit: () async throws -> Void
    @ViewBuilder let fields: Fields

    @Environment(\.dismiss) private var dismiss
    @State private var isBusy = false
    @State private var isDone = false
    @State private var errorMessage: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                FiloSheetHeader(title: title) { dismiss() }
                    .disabled(isBusy)
                Text(localized: isDone ? doneMessage ?? "" : message)
                    .filoFont(14)
                    .lineSpacing(4)
                    .foregroundStyle(FiloPalette.muted)
                if !isDone {
                    Group { fields }
                        .disabled(isBusy)
                        .onSubmit { if canSubmit { Task { await submit() } } }
                    if let errorMessage { FiloErrorBox(message: errorMessage) }
                    FiloButton(isBusy ? busyLabel : submitLabel, kind: danger ? .danger : .primary, fullWidth: true) {
                        Task { await submit() }
                    }
                    .disabled(!canSubmit || isBusy)
                }
            }
            .padding(20)
        }
        .foregroundStyle(FiloPalette.text)
        .announces(isDone ? doneMessage.map(L10n.string) : nil)
        .interactiveDismissDisabled(isBusy)
        .presentationDetents([.medium, .large])
        .presentationBackground(FiloPalette.surface)
    }

    private func submit() async {
        guard !isBusy else { return }
        errorMessage = validate().map(L10n.string)
        guard errorMessage == nil else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            try await onSubmit()
            isDone = doneMessage != nil
        } catch {
            errorMessage = ErrorMessages.message(for: error)
        }
    }
}
