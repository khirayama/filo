import SwiftUI
import UIKit

private struct FiloIsDesktopKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    var filoIsDesktop: Bool {
        get { self[FiloIsDesktopKey.self] }
        set { self[FiloIsDesktopKey.self] = newValue }
    }
}

struct FiloResponsiveContainer<Content: View>: View {
    let content: (Bool) -> Content

    init(@ViewBuilder content: @escaping (Bool) -> Content) {
        self.content = content
    }

    var body: some View {
        GeometryReader { proxy in
            content(proxy.size.width >= 1024)
                .environment(\.filoIsDesktop, proxy.size.width >= 1024)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }
}

// Mirrors the web ArticleRow: on mobile a feed/date line over a two-line
// title; on desktop one dense line whose actions appear on hover.
struct ArticleRowView: View {
    let article: ArticleListItem
    var selected = false
    // Off inside a single subscription, where every row has the same feed.
    var showFeed = true
    var onOpenFeed: (() -> Void)? = nil
    var onOpen: (() -> Void)? = nil
    // Called after the long-press menu opened the article in the browser.
    var onOpenedInBrowser: (() -> Void)? = nil
    var onToggleRead: (() -> Void)? = nil
    var onToggleReadingList: (() -> Void)? = nil
    var onToggleBookmark: (() -> Void)? = nil
    // Follows the selected row, so VoiceOver reads what J / K moved to.
    var accessibilityFocus: AccessibilityFocusState<Int?>.Binding
    @ObservedObject private var translations = TitleTranslationStore.shared
    @State private var showOriginal = false
    @State private var hovered = false
    // Bumped by a row action so the tap answers with a light tick.
    @State private var feedbackTick = 0
    @Environment(\.filoIsDesktop) private var isDesktop

    // 翻訳は端末内で走るので、届いた分から順に差し替わる
    private var translatedTitle: String? { translations.title(for: article.id) }
    private var displayTitle: String { (showOriginal ? nil : translatedTitle) ?? article.title }
    private var isRead: Bool { article.userState.isRead }
    private var titleLanguage: String? { showOriginal || translatedTitle == nil ? article.sourceLanguage : nil }
    // The weight, color and marks say this to the eye.
    private var stateDescription: String {
        [
            isRead ? "既読" : "未読",
            article.userState.inReadingList ? "リーディングリスト" : nil,
            article.userState.isBookmarked ? "ブックマーク" : nil,
        ].compactMap { $0.map(L10n.string) }.joined(separator: ", ")
    }
    private var readLabel: String { isRead ? "未読にする" : "既読にする" }
    private var readingListLabel: String { article.userState.inReadingList ? "リーディングリストから削除" : "リーディングリストに追加" }
    private var bookmarkLabel: String { article.userState.isBookmarked ? "ブックマークを解除" : "ブックマーク" }

    var body: some View {
        Group {
            if isDesktop {
                desktopRow
            } else {
                mobileRow
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // The whole row opens the article and shows the press: a button fills
        // the row behind its content, and the feed label, translation toggle
        // and actions stay tappable above it.
        .background {
            Button { onOpen?() } label: { Color.clear.contentShape(Rectangle()) }
                .buttonStyle(ArticleRowBackgroundStyle(highlighted: selected || hovered))
                .accessibilityLabel(Text(displayTitle, language: titleLanguage))
                .accessibilityValue(stateDescription)
                .accessibilityAddTraits(selected ? .isSelected : [])
                .accessibilityFocused(accessibilityFocus, equals: article.id)
                // Offered wherever the buttons themselves are shown.
                .accessibilityActions { rowActions }
        }
        .overlay(alignment: .leading) {
            if selected {
                Rectangle().fill(FiloPalette.accent).frame(width: 3)
            }
        }
        .overlay(alignment: .bottom) { FiloDivider() }
        .onHover { hovered = $0 }
        .sensoryFeedback(.impact(weight: .light), trigger: feedbackTick)
        .contextMenu {
            if safeHttpURL(article.canonicalUrl) != nil {
                Button(action: openInBrowser) {
                    Label { Text("ブラウザで開く") } icon: { Image(filoIcon: .externalLink) }
                }
            }
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder
    private var rowActions: some View {
        if let onToggleRead { Button(L10n.string(readLabel), action: onToggleRead) }
        if let onToggleReadingList { Button(L10n.string(readingListLabel), action: onToggleReadingList) }
        if let onToggleBookmark { Button(L10n.string(bookmarkLabel), action: onToggleBookmark) }
        if safeHttpURL(article.canonicalUrl) != nil { Button(L10n.string("ブラウザで開く"), action: openInBrowser) }
    }

    private func openInBrowser() {
        guard let url = safeHttpURL(article.canonicalUrl) else { return }
        UIApplication.shared.open(url)
        onOpenedInBrowser?()
    }

    private func act(_ action: () -> Void) {
        feedbackTick += 1
        action()
    }

    private var mobileRow: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                if showFeed { feedLabel }
                translationToggle
                Spacer(minLength: 0)
                date
                actions
                    .padding(.vertical, -8)
                    .padding(.trailing, -10)
            }
            .frame(minHeight: 24)
            title
                .filoFont(15, isRead ? .regular : .semibold)
                .lineSpacing(4)
                .lineLimit(2)
        }
        .padding(.horizontal, FiloMetrics.gutter)
        .padding(.vertical, 12)
    }

    private var desktopRow: some View {
        HStack(spacing: 16) {
            if showFeed {
                feedLabel
                    .frame(width: 160, alignment: .leading)
            }
            HStack(spacing: 8) {
                translationSlot
                title
                    .filoFont(14, isRead ? .regular : .semibold)
                    .lineLimit(1)
                    .layoutPriority(1)
                if let preview = article.previewText, !preview.isEmpty {
                    Text(preview)
                        .filoFont(13)
                        .foregroundStyle(FiloPalette.muted)
                        .lineLimit(1)
                        .frame(minWidth: 80, alignment: .leading)
                        .allowsHitTesting(false)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            ZStack(alignment: .trailing) {
                HStack(spacing: 10) {
                    marks
                    date
                }
                .opacity(hovered || selected ? 0 : 1)
                actions
                    .opacity(hovered || selected ? 1 : 0)
                    // Invisible actions must not keep a hit area over the date.
                    .allowsHitTesting(hovered || selected)
            }
            .frame(minWidth: 44, alignment: .trailing)
        }
        .frame(minHeight: 40)
        .padding(.horizontal, FiloMetrics.desktopGutter)
    }

    @ViewBuilder
    private var feedLabel: some View {
        let label = Text(article.feed.title)
            .filoFont(12)
            .foregroundStyle(FiloPalette.muted)
            .lineLimit(1)
            .truncationMode(.tail)
        if let onOpenFeed {
            Button(action: onOpenFeed) { label.contentShape(Rectangle()) }
                .buttonStyle(.plain)
        } else {
            label
        }
    }

    @ViewBuilder
    private var translationToggle: some View {
        if translatedTitle != nil {
            Button {
                showOriginal.toggle()
            } label: {
                translationChip
            }
            .buttonStyle(.plain)
            .fixedSize()
        }
    }

    // デスクトップでは翻訳オン中、全行のタイトル前に同じ幅の枠を置き、
    // トグルの有無でタイトルの開始位置がずれないようにする
    @ViewBuilder
    private var translationSlot: some View {
        if translatedTitle != nil {
            translationToggle
        } else if translations.isEnabled {
            translationChip
                .fixedSize()
                .hidden()
                .accessibilityHidden(true)
        }
    }

    // ラベルはタイトルが今表示している状態を示す。両方を重ねて幅を固定する
    private var translationChip: some View {
        ZStack {
            Text(localized: "翻訳").opacity(showOriginal ? 0 : 1)
            Text(localized: "原文").opacity(showOriginal ? 1 : 0)
        }
        .filoFont(10)
        .foregroundStyle(FiloPalette.muted)
        .padding(.horizontal, 5)
        .frame(minHeight: 18)
        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(FiloPalette.control, lineWidth: 1))
        // Taller to the finger than to the eye.
        .contentShape(Rectangle().inset(by: -8))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(showOriginal
            ? "\(L10n.string("原文")): \(L10n.string("翻訳を表示"))"
            : "\(L10n.string("翻訳")): \(L10n.string("原文を表示"))")
    }

    private var title: some View {
        Text(displayTitle)
            .foregroundStyle(isRead ? FiloPalette.muted : FiloPalette.text)
            .frame(maxWidth: .infinity, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
            // Taps fall through to the row button, which also speaks the title.
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    private var date: some View {
        Text(DateFormatting.compact(article.publishedAt ?? article.fetchedAt))
            .filoFont(12)
            .monospacedDigit()
            .foregroundStyle(FiloPalette.muted)
            .fixedSize()
            .allowsHitTesting(false)
    }

    // Saved states stay visible as small marks on desktop; the full toggle set
    // appears on hover (desktop) or is always present (touch).
    @ViewBuilder
    private var marks: some View {
        if article.userState.inReadingList || article.userState.isBookmarked {
            HStack(spacing: 4) {
                if article.userState.inReadingList {
                    FiloIcon(.playlist, size: 14, color: FiloPalette.accent)
                }
                if article.userState.isBookmarked {
                    FiloIcon(.bookmark, size: 14, color: FiloPalette.star, filled: true)
                }
            }
            .allowsHitTesting(false)
        }
    }

    private var actions: some View {
        HStack(spacing: 2) {
            if let onToggleRead {
                FiloIconButton(
                    .checkCircle,
                    label: readLabel,
                    color: isRead ? FiloPalette.accent : nil,
                    action: { act(onToggleRead) },
                )
            }
            if let onToggleReadingList {
                FiloIconButton(
                    .queueAdd,
                    label: readingListLabel,
                    color: article.userState.inReadingList ? FiloPalette.accent : nil,
                    action: { act(onToggleReadingList) },
                )
            }
            if let onToggleBookmark {
                FiloIconButton(
                    .bookmark,
                    label: bookmarkLabel,
                    color: article.userState.isBookmarked ? FiloPalette.star : nil,
                    filled: article.userState.isBookmarked,
                    action: { act(onToggleBookmark) },
                )
            }
        }
    }
}

private struct ArticleRowBackgroundStyle: ButtonStyle {
    let highlighted: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(highlighted ? FiloPalette.rowHover : FiloPalette.background)
            .overlay(configuration.isPressed ? FiloPalette.pressed : .clear)
    }
}

// The web ArticleListControls popover: title translation, read filter, sort
// order and read ordering behind one gear button.
struct ArticleListControls: View {
    @Binding var readFilter: Bool?
    @Binding var sort: String
    @Binding var readOrder: String
    @ObservedObject private var translations = TitleTranslationStore.shared
    @State private var isOpen = false

    var body: some View {
        FiloIconButton(.sliders, label: readFilter == nil ? "表示設定" : "表示設定（絞り込み中）") { isOpen = true }
            // A dot on the icon: the list is filtered by read state.
            .overlay(alignment: .topTrailing) {
                if readFilter != nil {
                    Circle()
                        .fill(FiloPalette.accent)
                        .frame(width: 8, height: 8)
                        .overlay(Circle().strokeBorder(FiloPalette.background, lineWidth: 1))
                        .padding(8)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .popover(isPresented: $isOpen, arrowEdge: .top) {
                content
                    .frame(width: 300)
                    .presentationCompactAdaptation(.popover)
                    .presentationBackground(FiloPalette.surface)
            }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 0) {
            if translations.isSupported {
                HStack(spacing: 12) {
                    HStack(spacing: 6) {
                        Text(localized: "タイトルを翻訳").filoFont(14)
                        if translations.isTranslating {
                            Text(localized: "翻訳中…")
                                .filoFont(12)
                                .foregroundStyle(FiloPalette.muted)
                        }
                    }
                    Spacer(minLength: 0)
                    FiloToggle(label: "タイトルを翻訳", isOn: Binding(
                        get: { translations.isEnabled },
                        set: { if $0 != translations.isEnabled { choose { translations.toggle() } } },
                    ))
                }
                .frame(minHeight: 44)
                FiloDivider()
                    .padding(.horizontal, -12)
                    .padding(.bottom, 4)
            }
            group("既読状態", top: 8) {
                FiloChip(label: "すべて", isOn: readFilter == nil) { choose { readFilter = nil } }
                FiloChip(label: "未読", isOn: readFilter == false) { choose { readFilter = false } }
                FiloChip(label: "既読", isOn: readFilter == true) { choose { readFilter = true } }
            }
            group("並び順", top: 16) {
                FiloChip(label: "公開日時が新しい順", isOn: sort == "published_at_desc") { choose { sort = "published_at_desc" } }
                FiloChip(label: "取得日時が新しい順", isOn: sort == "fetched_at_desc") { choose { sort = "fetched_at_desc" } }
            }
            group("既読の扱い", top: 16) {
                FiloChip(label: "既読で並び替えない", isOn: readOrder == "none") { choose { readOrder = "none" } }
                FiloChip(label: "既読は下", isOn: readOrder == "unread_first") { choose { readOrder = "unread_first" } }
                FiloChip(label: "既読は上", isOn: readOrder == "read_first") { choose { readOrder = "read_first" } }
            }
        }
        .foregroundStyle(FiloPalette.text)
        .padding(.horizontal, 12)
        .padding(.top, 4)
        .padding(.bottom, 14)
        .background {
            Button(L10n.string("閉じる")) { isOpen = false }
                .keyboardShortcut(.cancelAction)
                .opacity(0)
                .accessibilityHidden(true)
        }
    }

    private func group<Chips: View>(_ label: String, top: CGFloat, @ViewBuilder chips: () -> Chips) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(localized: label)
                .filoFont(12, .semibold)
                .foregroundStyle(FiloPalette.muted)
                .accessibilityAddTraits(.isHeader)
            FlowLayout(spacing: 6) { chips() }
        }
        .padding(.top, top)
    }

    private func choose(_ action: () -> Void) {
        action()
        isOpen = false
    }
}

// Rows of an article list inside a plain List: no insets, no system
// separators (rows draw their own full-width hairline).
extension View {
    func filoListRow() -> some View {
        listRowInsets(EdgeInsets())
            .listRowSeparator(.hidden)
            .listRowBackground(FiloPalette.background)
    }
}
