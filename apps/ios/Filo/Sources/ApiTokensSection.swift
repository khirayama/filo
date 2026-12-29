import SwiftUI

// The API token card in the settings: issue a token, copy it while it is
// shown, and delete the ones no longer used. The screen holds the created
// token so that reloading the settings does not lose it.
struct ApiTokensSection: View {
    @Binding var created: CreatedApiToken?

    @State private var tokens: [ApiToken]?
    @State private var name = ""
    @State private var isCreating = false
    @State private var errorMessage: String?
    @State private var deleting: ApiToken?

    private static let maxNameLength = 50

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            FiloSectionTitle(title: "APIトークン")
            FiloCard {
                FiloCardRow(hint: "AIツールなどの外部プログラムから、MCPで購読・記事・リーディングリストを読み書きするためのトークンです。", stacked: true) {
                    HStack(spacing: 8) {
                        FiloTextField(placeholder: "例: Claude Code", text: $name) { Task { await create() } }
                            .environment(\.filoFieldLabel, "トークンの名前")
                            .onChange(of: name) { _, value in
                                if value.count > Self.maxNameLength { name = String(value.prefix(Self.maxNameLength)) }
                            }
                        FiloButton(isCreating ? "発行中…" : "トークンを発行") { Task { await create() } }
                            .disabled(isCreating)
                            .fixedSize()
                    }
                }
                if let created {
                    CreatedApiTokenRow(created: created).id(created.id)
                }
                if let errorMessage {
                    FiloErrorBox(message: errorMessage) { Task { await load() } }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                }
                if let tokens {
                    if tokens.isEmpty {
                        FiloCardRow(hint: "発行済みのトークンはありません。") { EmptyView() }
                    }
                    ForEach(tokens) { token in
                        FiloCardRow { row(token) }
                    }
                } else if errorMessage == nil {
                    FiloSpinner()
                }
            }
        }
        .task { await load() }
        .confirmationDialog("トークンを削除しますか？", isPresented: Binding(
            get: { deleting != nil },
            set: { if !$0 { deleting = nil } },
        ), titleVisibility: .visible, presenting: deleting) { token in
            Button("削除する", role: .destructive) { Task { await delete(token) } }
        } message: { token in
            Text(L10n.format("「%@」を使っている連携は使えなくなります。", displayName(token)))
        }
    }

    private func row(_ token: ApiToken) -> some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 2) {
                Text(displayName(token)).filoFont(14)
                Text(L10n.format("%@に発行", DateFormatting.date(token.createdAt)))
                    .filoFont(12)
                    .foregroundStyle(FiloPalette.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            FiloButton("削除", small: true) { deleting = token }
                .accessibilityLabel("\(L10n.string("削除")): \(displayName(token))")
        }
    }

    private func displayName(_ token: ApiToken) -> String {
        token.name.isEmpty ? L10n.string("名前なし") : token.name
    }

    private func load() async {
        errorMessage = nil
        do {
            tokens = try await APIClient.shared.listApiTokens()
        } catch {
            errorMessage = ErrorMessages.message(for: error)
        }
    }

    private func create() async {
        guard !isCreating else { return }
        isCreating = true
        errorMessage = nil
        do {
            let token = try await APIClient.shared.createApiToken(name: name.trimmingCharacters(in: .whitespacesAndNewlines))
            FiloAnalytics.track("create_api_token")
            created = token
            tokens = [ApiToken(id: token.id, name: token.name, createdAt: token.createdAt)] + (tokens ?? [])
            name = ""
        } catch {
            errorMessage = ErrorMessages.message(for: error)
        }
        isCreating = false
    }

    private func delete(_ token: ApiToken) async {
        errorMessage = nil
        do {
            try await APIClient.shared.deleteApiToken(token.id)
            FiloAnalytics.track("delete_api_token")
            tokens?.removeAll { $0.id == token.id }
            if created?.id == token.id { created = nil }
        } catch {
            errorMessage = ErrorMessages.message(for: error)
        }
    }
}

private struct CreatedApiTokenRow: View {
    let created: CreatedApiToken

    @State private var exampleName: String

    init(created: CreatedApiToken) {
        self.created = created
        _exampleName = State(initialValue: created.setupExamples.first?.name ?? "")
    }

    var body: some View {
        FiloCardRow(stacked: true) {
            Text(localized: "このトークンは今だけ表示されます。コピーして安全な場所に保管してください。")
                .filoFont(13)
                .lineSpacing(4)
            CopyableText(label: "トークン", value: created.token)
            CopyableText(label: "MCPエンドポイント", value: created.endpoint)
            if let example = created.setupExamples.first(where: { $0.name == exampleName }) {
                FiloField(label: "AIツールの設定例") {
                    FiloSelect(
                        selection: $exampleName,
                        options: created.setupExamples.map { ($0.name, $0.name) },
                        label: "AIツールの設定例",
                    )
                }
                CopyableText(label: example.location ?? "ターミナルで実行", value: example.snippet)
                    .id(example.name)
            }
        }
        .announces(L10n.string("このトークンは今だけ表示されます。コピーして安全な場所に保管してください。"))
    }
}

private struct CopyableText: View {
    let label: String
    let value: String

    @State private var isCopied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Text(localized: label).filoFont(13, .semibold)
                Spacer(minLength: 0)
                FiloButton(isCopied ? "コピーしました" : "コピー", small: true) {
                    UIPasteboard.general.string = value
                    isCopied = true
                }
                .accessibilityLabel("\(L10n.string(isCopied ? "コピーしました" : "コピー")): \(L10n.string(label))")
            }
            Text(verbatim: value)
                .filoFont(12)
                .monospaced()
                .lineSpacing(3)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(RoundedRectangle(cornerRadius: FiloMetrics.radius).fill(FiloPalette.hover))
        }
        .announces(isCopied ? L10n.string("コピーしました") : nil)
        .task(id: isCopied) {
            guard isCopied else { return }
            try? await Task.sleep(for: .seconds(2))
            isCopied = false
        }
    }
}
