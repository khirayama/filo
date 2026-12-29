import SwiftUI
import UIKit

// Keyboard operation, shared by every screen (web `lib/articleShortcuts.ts`,
// Android `Shortcuts.kt`). The keys are listed in SPEC/SHORTCUTS.md.

// Single keys can be switched off (WCAG 2.1.4): dictation and shaky hands hit
// them by accident. Kept on the device, because it is about its keyboard.
@MainActor
final class ShortcutPreference: ObservableObject {
    static let shared = ShortcutPreference()
    private static let key = "filo:shortcuts"

    @Published var isEnabled: Bool {
        didSet { UserDefaults.standard.set(isEnabled, forKey: Self.key) }
    }

    private init() { isEnabled = UserDefaults.standard.object(forKey: Self.key) as? Bool ?? true }
}

// The digits follow the order of the sidebar.
enum AppDestination: Int, CaseIterable {
    case allArticles = 1, readingList, bookmarks, subscriptions, tags, status, settings

    var label: String {
        switch self {
        case .allArticles: return "全ての記事"
        case .readingList: return "リーディングリスト"
        case .bookmarks: return "ブックマーク"
        case .subscriptions: return "購読管理"
        case .tags: return "タグ管理"
        case .status: return "処理ステータス"
        case .settings: return "設定"
        }
    }

    var key: KeyEquivalent { KeyEquivalent(Character("\(rawValue)")) }
}

// A catalog line is "keys", two spaces, then what they do, in one string.
struct ShortcutLine {
    let keys: String
    let label: String

    init(_ entry: String) {
        let localized = L10n.string(entry)
        let gap = localized.range(of: "  ")
        keys = gap.map { String(localized[..<$0.lowerBound]) } ?? ""
        label = gap.map { String(localized[$0.upperBound...]) } ?? localized
    }

    init(keys: String, label: String) {
        self.keys = keys
        self.label = label
    }
}

struct KeyCommand {
    // Named in the list iPadOS shows while ⌘ is held.
    let label: String
    let key: KeyEquivalent
    var modifiers: EventModifiers = []
    let action: () -> Void

    init(_ entry: String, _ key: KeyEquivalent, modifiers: EventModifiers = [], action: @escaping () -> Void) {
        label = ShortcutLine(entry).label
        self.key = key
        self.modifiers = modifiers
        self.action = action
    }
}

private struct FiloShortcutsBlockedKey: EnvironmentKey {
    static let defaultValue = false
}

private struct FiloEscapeKey: EnvironmentKey {
    static let defaultValue: (() -> Void)? = nil
}

extension EnvironmentValues {
    // True for a screen under the open drawer, or while the web page it shows
    // is being typed in.
    var filoShortcutsBlocked: Bool {
        get { self[FiloShortcutsBlockedKey.self] }
        set { self[FiloShortcutsBlockedKey.self] = newValue }
    }

    // What Escape does on a screen without a back button of its own.
    var filoEscape: (() -> Void)? {
        get { self[FiloEscapeKey.self] }
        set { self[FiloEscapeKey.self] = newValue }
    }
}

extension View {
    // Escape works even when the single keys are switched off.
    func keyCommands(_ commands: [KeyCommand], alwaysOn: Bool = false) -> some View {
        background(KeyCommandButtons(commands: commands, alwaysOn: alwaysOn))
    }
}

private final class KeyCommandBox {
    var commands: [KeyCommand] = []
}

private struct KeyCommandButtons: View {
    let commands: [KeyCommand]
    let alwaysOn: Bool
    @ObservedObject private var preference = ShortcutPreference.shared
    @Environment(\.filoShortcutsBlocked) private var isBlocked
    // SwiftUI keeps the action a shortcut was registered with. Going through
    // this one runs what the screen last asked for.
    @State private var current = KeyCommandBox()

    var body: some View {
        let _ = current.commands = commands
        if !isBlocked, alwaysOn || preference.isEnabled {
            ZStack {
                ForEach(commands.indices, id: \.self) { index in
                    Button(commands[index].label) {
                        // The keys reach the screen under a sheet or an alert too.
                        if !isPresentingModal, current.commands.indices.contains(index) { current.commands[index].action() }
                    }
                    .keyboardShortcut(commands[index].key, modifiers: commands[index].modifiers)
                }
            }
            .frame(width: 1, height: 1)
            .opacity(0)
            .accessibilityHidden(true)
        }
    }

    private var isPresentingModal: Bool {
        UIApplication.shared.connectedScenes
            .compactMap { ($0 as? UIWindowScene)?.keyWindow }
            .contains { $0.rootViewController?.presentedViewController != nil }
    }
}

// The row the keyboard is on. When it leaves the list, the one that takes its
// place is next.
struct ArticleSelection: Equatable {
    private(set) var id: Int?
    private var index = 0
    var visibleIds: Set<Int> = []

    mutating func clear() { id = nil }

    mutating func select(_ id: Int, in articles: [ArticleListItem]) {
        guard let index = articles.firstIndex(where: { $0.id == id }) else { return }
        self.id = id
        self.index = index
    }

    mutating func update(_ articles: [ArticleListItem]) {
        guard let id else { return }
        if let index = articles.firstIndex(where: { $0.id == id }) {
            self.index = index
        } else if articles.isEmpty {
            self.id = nil
        } else {
            index = min(index, articles.count - 1)
            self.id = articles[index].id
        }
    }

    // From the selected row, or to the first one on screen when that is out of sight.
    mutating func move(_ offset: Int, in articles: [ArticleListItem]) {
        guard !articles.isEmpty else { return }
        if let id, visibleIds.contains(id), let current = articles.firstIndex(where: { $0.id == id }) {
            index = min(max(current + offset, 0), articles.count - 1)
        } else {
            index = articles.firstIndex { visibleIds.contains($0.id) } ?? 0
        }
        id = articles[index].id
    }

    mutating func selectedOrFirst(in articles: [ArticleListItem]) -> ArticleListItem? {
        guard let article = articles.first(where: { $0.id == id }) ?? articles.first else { return nil }
        select(article.id, in: articles)
        return article
    }
}

// J / K and the arrows keep moving while they are held, which a key command
// does not do for a page that holds the focus.
extension View {
    func articleKeyNavigation(_ move: @escaping (Int) -> Void) -> some View {
        modifier(ArticleKeyNavigation(move: move))
    }
}

private struct ArticleKeyNavigation: ViewModifier {
    let move: (Int) -> Void
    @ObservedObject private var preference = ShortcutPreference.shared
    @FocusState private var isFocused: Bool

    func body(content: Content) -> some View {
        content
            .focusable()
            .focused($isFocused)
            .focusEffectDisabled()
            .onAppear { isFocused = true }
            .onKeyPress(keys: ["j", .downArrow, "k", .upArrow], phases: [.down, .repeat]) { press in
                guard preference.isEnabled, press.modifiers.isEmpty else { return .ignored }
                move(press.key == "j" || press.key == .downArrow ? 1 : -1)
                return .handled
            }
    }
}

struct ShortcutHelpView: View {
    var reading = false
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric private var keyWidth: CGFloat = 84

    private static let articleLines = [
        "J / ↓  次の記事",
        "K / ↑  前の記事",
        "Enter / O  記事を開く",
        "V  元記事を開く",
        "M  既読／未読",
        "S  リーディングリスト",
        "B  ブックマーク",
        "R  更新",
        "Shift+A  すべて既読",
    ]
    private static let readingLines = [
        "Space  読み上げ開始／停止",
        "J  次の記事",
        "K  前の記事",
        "S  リーディングリスト",
        "V  元記事を開く",
    ]
    private static let commonLines = ["Esc  閉じる／戻る", "?  この一覧"]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            FiloSheetHeader(title: "キーボードショートカット") { dismiss() }
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if reading {
                        group(nil, (Self.readingLines + Self.commonLines).map { ShortcutLine($0) })
                    } else {
                        group("記事一覧", Self.articleLines.map { ShortcutLine($0) })
                        group("すべての画面", AppDestination.allCases.map {
                            ShortcutLine(keys: "\($0.rawValue)", label: L10n.string($0.label))
                        } + Self.commonLines.map { ShortcutLine($0) })
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .foregroundStyle(FiloPalette.text)
        .padding(20)
        .presentationDetents([.medium, .large])
        .presentationBackground(FiloPalette.surface)
    }

    private func group(_ title: String?, _ lines: [ShortcutLine]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let title {
                Text(verbatim: L10n.string(title))
                    .filoFont(12, .semibold)
                    .foregroundStyle(FiloPalette.muted)
                    .accessibilityAddTraits(.isHeader)
            }
            ForEach(lines, id: \.keys) { line in
                HStack(alignment: .firstTextBaseline, spacing: 16) {
                    Text(verbatim: line.keys)
                        .filoFont(14, .medium)
                        .monospacedDigit()
                        .frame(width: keyWidth, alignment: .leading)
                    Text(verbatim: line.label)
                        .filoFont(14)
                        .foregroundStyle(FiloPalette.muted)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}
