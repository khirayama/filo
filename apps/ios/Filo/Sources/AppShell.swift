import SwiftUI
import UIKit

// Every signed-in screen shares one header, like the web AppShell: an optional
// back button (task screens), the title, and trailing actions. On mobile the
// header is led by the menu button unless the screen has a back button.

private struct FiloOpenDrawerKey: EnvironmentKey {
    static let defaultValue: (() -> Void)? = nil
}

// Set while a screen has its own history: back steps through it, and a close
// button leaves the screen directly.
private struct FiloHistoryBackKey: EnvironmentKey {
    static let defaultValue: (() -> Void)? = nil
}

extension EnvironmentValues {
    var filoHistoryBack: (() -> Void)? {
        get { self[FiloHistoryBackKey.self] }
        set { self[FiloHistoryBackKey.self] = newValue }
    }

    // Set by the app shell on mobile; nil where there is no drawer (desktop).
    var filoOpenDrawer: (() -> Void)? {
        get { self[FiloOpenDrawerKey.self] }
        set { self[FiloOpenDrawerKey.self] = newValue }
    }
}

struct FiloPage<Actions: View, Content: View>: View {
    let title: String
    var showsBack = false
    @ViewBuilder var actions: Actions
    @ViewBuilder var content: Content

    @Environment(\.dismiss) private var dismiss
    @Environment(\.filoEscape) private var escape

    init(
        _ title: String,
        showsBack: Bool = false,
        @ViewBuilder actions: () -> Actions = { EmptyView() },
        @ViewBuilder content: () -> Content,
    ) {
        self.title = title
        self.showsBack = showsBack
        self.actions = actions()
        self.content = content()
    }

    var body: some View {
        VStack(spacing: 0) {
            FiloPageHeader(title: title, showsBack: showsBack) { actions }
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        }
        .background(FiloPalette.background)
        .foregroundStyle(FiloPalette.text)
        .toolbar(.hidden, for: .navigationBar)
        .modifier(FiloPageEscape(action: showsBack ? { dismiss() } : escape))
    }
}

// Escape, and the VoiceOver scrub, go back from any screen above the articles.
private struct FiloPageEscape: ViewModifier {
    let action: (() -> Void)?

    func body(content: Content) -> some View {
        content
            .keyCommands(action.map { [KeyCommand("Esc  閉じる／戻る", .escape, action: $0)] } ?? [], alwaysOn: true)
            .accessibilityAction(.escape) { action?() }
    }
}

struct FiloPageHeader<Actions: View>: View {
    let title: String
    var showsBack = false
    @ViewBuilder var actions: Actions

    @Environment(\.dismiss) private var dismiss
    @Environment(\.filoOpenDrawer) private var openDrawer
    @Environment(\.filoHistoryBack) private var historyBack
    @Environment(\.filoIsDesktop) private var isDesktop

    var body: some View {
        let gutter = isDesktop ? FiloMetrics.desktopGutter : FiloMetrics.gutter
        let hasLead = showsBack || (!isDesktop && openDrawer != nil)
        HStack(spacing: 4) {
            if showsBack, let historyBack {
                FiloIconButton(.back, label: "戻る", action: historyBack)
                FiloIconButton(.close, label: "閉じる") { dismiss() }
            } else if showsBack {
                FiloIconButton(.back, label: "戻る") { dismiss() }
            } else if !isDesktop, let openDrawer {
                FiloIconButton(.menu, label: "メニュー", action: openDrawer)
            }
            Text(localized: title)
                .filoFont(18, .bold)
                .lineLimit(1)
                .truncationMode(.tail)
                .accessibilityAddTraits(.isHeader)
                .padding(.leading, hasLead ? 4 : 0)
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 4) { actions }
        }
        .padding(.leading, hasLead ? gutter - 8 : gutter)
        // Icon buttons carry their own inset, so they end near the gutter.
        .padding(.trailing, gutter - 8)
        .frame(minHeight: isDesktop ? FiloMetrics.desktopHeaderHeight : FiloMetrics.headerHeight)
        .background(FiloPalette.background.opacity(0.92).background(.ultraThinMaterial).ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) { FiloDivider() }
        .zIndex(1)
    }
}

// Hiding the navigation bar also disables the edge swipe back in SwiftUI;
// restore it so every pushed screen can still be dismissed by gesture.
extension UINavigationController: @retroactive UIGestureRecognizerDelegate {
    override open func viewDidLoad() {
        super.viewDidLoad()
        interactivePopGestureRecognizer?.delegate = self
    }

    public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        gestureRecognizer == interactivePopGestureRecognizer ? viewControllers.count > 1 : true
    }
}

// MARK: - Sidebar navigation (desktop sidebar and mobile drawer)

private typealias Metrics = FiloSidebarMetrics

struct SidebarNav: View {
    @ObservedObject var model: ArticlesViewModel
    // nil while an articles view is showing; the pushed route otherwise.
    let activeRoute: AppRoute?
    let onSelectView: () -> Void
    let onRoute: (AppRoute) -> Void
    var onClose: (() -> Void)?
    // The drawer is rebuilt each time it opens; what is expanded outlives it.
    // Kept in view state because writes to @AppStorage do not animate.
    @State private var expanded = Self.loadExpanded()

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let untaggedKey = -1

    private static let expandedKey = "filo:sidebar-expanded"

    private static func loadExpanded() -> Set<Int> {
        let stored = UserDefaults.standard.string(forKey: expandedKey) ?? ""
        return Set(stored.split(separator: ",").compactMap { Int($0) })
    }

    private func toggleExpanded(_ key: Int) {
        var next = expanded
        if next.contains(key) { next.remove(key) } else { next.insert(key) }
        // Folds by height, a little faster on the way out.
        let duration = next.contains(key) ? 0.2 : 0.15
        withAnimation(reduceMotion ? nil : .timingCurve(0.32, 0.72, 0, 1, duration: duration)) {
            expanded = next
        }
        UserDefaults.standard.set(next.map(String.init).joined(separator: ","), forKey: Self.expandedKey)
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: Metrics.section) {
                    VStack(spacing: 0) {
                        viewRow("全ての記事", icon: .inbox, count: model.unreadCounts.allArticles, isActive: isViewActive(tagId: nil, readingList: false, bookmarked: false)) {
                            model.selectView()
                        }
                        viewRow("リーディングリスト", icon: .playlist, count: model.unreadCounts.readingList, isActive: isViewActive(tagId: nil, readingList: true, bookmarked: false)) {
                            model.selectView(readingList: true)
                        }
                        viewRow("ブックマーク", icon: .bookmark, isActive: isViewActive(tagId: nil, readingList: false, bookmarked: true)) {
                            model.selectView(bookmarked: true)
                        }
                    }

                    VStack(alignment: .leading, spacing: 0) {
                        Text(localized: "フィード")
                            .filoFont(12, .semibold)
                            .foregroundStyle(FiloPalette.muted)
                            .padding(.leading, Metrics.inset + Metrics.nudge)
                            .padding(.trailing, Metrics.inset)
                            .frame(minHeight: Metrics.label)
                            .accessibilityAddTraits(.isHeader)

                        ForEach(model.tags) { tag in
                            group(key: tag.id, tag: tag, label: tag.name, items: model.subscriptions.filter { $0.tagIds.contains(tag.id) })
                        }
                        let untagged = model.subscriptions.filter { $0.tagIds.isEmpty }
                        if !untagged.isEmpty {
                            group(key: Self.untaggedKey, tag: nil, label: "タグなし", items: untagged)
                        }
                    }

                    VStack(spacing: 0) {
                        routeRow("購読管理", icon: .rss, route: .subscriptions)
                        routeRow("タグ管理", icon: .tag, route: .tags)
                        routeRow("処理ステータス", icon: .activity, route: .status)
                        routeRow("設定", icon: .gear, route: .settings)
                    }
                    .padding(.top, Metrics.section)
                    .overlay(alignment: .top) { FiloDivider() }
                }
                .padding(.horizontal, Metrics.pad)
                .padding(.top, max(0, Metrics.section - Metrics.pad))
                .padding(.bottom, Metrics.pad)
            }
            .scrollIndicators(.hidden)
        }
        .foregroundStyle(FiloPalette.text)
    }

    private var header: some View {
        HStack(spacing: 0) {
            Button(action: { model.selectView(); onSelectView() }) {
                HStack(spacing: Metrics.gap) {
                    // The logo has wide margins around the mark: at this size
                    // the mark itself, not the image, fills the icon column.
                    FiloLogo(size: Metrics.icon * 1.7)
                        .frame(width: Metrics.icon, height: Metrics.icon)
                    Text(verbatim: "Filo")
                        .filoFont(17, .bold)
                        .lineLimit(1)
                }
                .padding(.horizontal, Metrics.inset)
                .frame(maxWidth: .infinity, minHeight: Metrics.row, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(NavRowStyle(isActive: false))
            .accessibilityLabel(Text(localized: "全ての記事"))
            Menu {
                Button { onRoute(.addFeed) } label: {
                    Label { Text("フィードを追加") } icon: { Image(filoIcon: .rss) }
                }
                Button { onRoute(.addArticle("")) } label: {
                    Label { Text("記事を追加") } icon: { Image(filoIcon: .playlist) }
                }
            } label: {
                NavIconLabel(icon: .plus)
            }
            .tint(FiloPalette.text)
            .accessibilityLabel(Text(localized: "追加"))
            if let onClose {
                Button(action: onClose) { NavIconLabel(icon: .close) }
                    .keyboardShortcut(.cancelAction)
                    .buttonStyle(NavRowStyle(isActive: false))
                    .accessibilityLabel(Text(localized: "閉じる"))
            }
        }
        .padding(Metrics.pad)
        .frame(minHeight: Metrics.band)
    }

    private func isViewActive(tagId: Int?, readingList: Bool, bookmarked: Bool) -> Bool {
        activeRoute == nil
            && model.selectedTagId == tagId
            && model.readingListOnly == readingList
            && model.bookmarkedOnly == bookmarked
    }

    private func viewRow(_ title: String, icon: FiloIconName, count: Int? = nil, isActive: Bool, select: @escaping () -> Void) -> some View {
        Button {
            select()
            onSelectView()
        } label: {
            NavRowLabel(icon: icon, title: title, count: count, isActive: isActive)
        }
        .buttonStyle(NavRowStyle(isActive: isActive))
    }

    private func routeRow(_ title: String, icon: FiloIconName, route: AppRoute) -> some View {
        let isActive = activeRoute == route
        return Button { onRoute(route) } label: {
            NavRowLabel(icon: icon, title: title, isActive: isActive)
        }
        .buttonStyle(NavRowStyle(isActive: isActive))
    }

    // A tag row: the disclosure button sits in the icon slot so labels line up
    // with the plain navigation rows above.
    @ViewBuilder
    private func group(key: Int, tag: Tag?, label: String, items: [Subscription]) -> some View {
        let unread = items.reduce(0) { $0 + $1.unreadCount }
        let isExpanded = expanded.contains(key)
        let isActive = tag.map { isViewActive(tagId: $0.id, readingList: false, bookmarked: false) } ?? false
        ZStack(alignment: .leading) {
            if let tag {
                Button {
                    model.selectView(tagId: tag.id)
                    onSelectView()
                } label: {
                    NavRowLabel(title: label, count: unread, isActive: isActive)
                }
                .buttonStyle(NavRowStyle(isActive: isActive))
            } else {
                // The untagged group has no list of its own: the whole row expands.
                Button {
                    toggleExpanded(key)
                } label: {
                    NavRowLabel(title: label, count: unread, isActive: false, muted: true)
                }
                .buttonStyle(NavRowStyle(isActive: false))
                .accessibilityHidden(true)
            }
            Button {
                toggleExpanded(key)
            } label: {
                NavIconLabel(icon: .chevronRight, rotation: isExpanded ? 90 : 0)
                    .animation(reduceMotion ? nil : .timingCurve(0.23, 1, 0.32, 1, duration: 0.2), value: isExpanded)
            }
            .buttonStyle(NavRowStyle(isActive: false))
            .accessibilityLabel("\(label): \(L10n.string(isExpanded ? "折りたたむ" : "展開"))")
        }
        // Clipped, so the rows are uncovered as the group grows.
        VStack(spacing: 0) {
            if isExpanded {
                ForEach(items) { subscription in
                    subscriptionRow(subscription)
                }
            }
        }
        .frame(maxWidth: .infinity)
        .clipped()
    }

    private func subscriptionRow(_ subscription: Subscription) -> some View {
        let isActive = activeRoute == .subscriptionDetail(subscription.id)
        let unhealthy = subscription.initialFetchStatus == "failed" || subscription.feedHealthStatus == "paused"
        let stale = subscription.feedHealthStatus == "stale"
        return Button { onRoute(.subscriptionDetail(subscription.id)) } label: {
            HStack(spacing: Metrics.gap) {
                Text(subscription.displayTitle)
                    .filoFont(15, isActive ? .semibold : .regular)
                    .foregroundStyle(stale ? FiloPalette.muted : FiloPalette.text)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if unhealthy {
                    Circle().fill(FiloPalette.danger).frame(width: 6, height: 6)
                        .accessibilityLabel(Text(localized: "更新異常"))
                }
                if subscription.unreadCount > 0 {
                    NavCount(count: subscription.unreadCount, isActive: isActive)
                }
            }
            .padding(.leading, Metrics.text)
            .padding(.trailing, Metrics.inset)
            .frame(minHeight: Metrics.row)
            .contentShape(Rectangle())
        }
        .buttonStyle(NavRowStyle(isActive: isActive))
    }
}

private struct NavRowLabel: View {
    // Without an icon the label still starts where the other labels do.
    var icon: FiloIconName?
    let title: String
    var count: Int?
    let isActive: Bool
    var muted = false

    var body: some View {
        HStack(spacing: Metrics.gap) {
            if let icon {
                FiloIcon(icon, size: Metrics.icon, color: isActive ? FiloPalette.accent : FiloPalette.muted, stroke: NavIconLabel.stroke)
            }
            Text(localized: title)
                .filoFont(15, isActive ? .semibold : .regular)
                .foregroundStyle(muted ? FiloPalette.muted : FiloPalette.text)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let count, count > 0 {
                NavCount(count: count, isActive: isActive)
            }
        }
        .padding(.leading, icon == nil ? Metrics.text : Metrics.inset)
        .padding(.trailing, Metrics.inset)
        .frame(minHeight: Metrics.row)
        .contentShape(Rectangle())
    }
}

// The header's buttons and the tag rows' disclosure: a square as tall as a row,
// so its glyph lands on the icon column (left) or on its mirror (right).
private struct NavIconLabel: View {
    // 2.25 units of the 24-unit icon grid are 1.5pt at 16pt.
    static let stroke: CGFloat = 2.25

    let icon: FiloIconName
    var rotation: Double = 0

    var body: some View {
        FiloIcon(icon, size: Metrics.icon, color: FiloPalette.muted, stroke: Self.stroke)
            .rotationEffect(.degrees(rotation))
            .frame(width: Metrics.row, height: Metrics.row)
            .contentShape(Rectangle())
    }
}

// Centered under the header's trailing button; a longer number grows to the
// left, where the label gives way.
private struct NavCount: View {
    let count: Int
    let isActive: Bool

    var body: some View {
        Text(verbatim: "\(count)")
            .filoFont(12)
            .monospacedDigit()
            .lineLimit(1)
            .fixedSize()
            .accessibilityLabel(L10n.format("未読%ld件", count))
            .foregroundStyle(isActive ? FiloPalette.text : FiloPalette.muted)
            .frame(minWidth: Metrics.icon)
    }
}

private struct NavRowStyle: ButtonStyle {
    let isActive: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(
                RoundedRectangle(cornerRadius: Metrics.radius)
                    .fill(isActive ? FiloPalette.accentSoft : (configuration.isPressed ? FiloPalette.pressed : .clear))
            )
            .accessibilityAddTraits(isActive ? .isSelected : [])
    }
}
