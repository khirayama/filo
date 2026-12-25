import SwiftUI

// MARK: - Subscription detail

@MainActor
final class SubscriptionDetailViewModel: ObservableObject {
    @Published var subscription: Subscription?
    @Published var allTags: [Tag] = []
    @Published var articles: [ArticleListItem] = []
    @Published var nextCursor: String?
    @Published var hasNewArticles = false
    @Published private var newArticleBaseline: (filters: ArticleListFilters, id: Int)?
    // "Mark all as read" covers what this list has loaded, never what arrived after.
    var markAllUpToArticleId: Int? {
        guard let newArticleBaseline, newArticleBaseline.filters == filters else { return nil }
        return newArticleBaseline.id
    }
    @Published var isLoading = true
    @Published var isLoadingMore = false
    @Published var isGone = false
    @Published var errorMessage: String?
    @Published var loadMoreError: String?
    @Published var openInBrowserByDefault = false
    @Published var markReadOnOpen = false
    @Published var isMarkingAllRead = false
    @Published var markAllReadNotice: String?

    @Published var sort = "published_at_desc" {
        didSet {
            if !applyingDefaultSort { selectedSort = sort }
            if sort != oldValue { invalidateArticleRequests() }
        }
    }
    @Published var readFilter: Bool? {
        didSet { if readFilter != oldValue { invalidateArticleRequests() } }
    }
    @Published var readOrder = "unread_first" {
        didSet { if readOrder != oldValue { invalidateArticleRequests() } }
    }

    private var pendingArticles: Set<Int> = []
    private var articleGeneration = 0
    private var selectedSort: String?
    private var applyingDefaultSort = false

    let subscriptionId: Int

    init(subscriptionId: Int) {
        self.subscriptionId = subscriptionId
    }

    private var filters: ArticleListFilters {
        ArticleListFilters(
            subscriptionId: subscriptionId,
            tagId: nil,
            read: readFilter,
            sort: sort,
            readOrder: readOrder
        )
    }

    func load() async {
        isLoading = true
        errorMessage = nil
        do {
            subscription = try await APIClient.shared.getSubscription(subscriptionId)
            allTags = (try? await APIClient.shared.listTags()) ?? []
            // 初期並び順は current user の articleSortOrder に従う
            if let settings = try? await APIClient.shared.getSettings() {
                applyingDefaultSort = true
                sort = selectedSort ?? settings.articleSortOrder
                applyingDefaultSort = false
                openInBrowserByDefault = settings.openInBrowserByDefault
                markReadOnOpen = settings.markReadOnOpen
            }
            await reloadArticles()
        } catch let error as APIError where error.status == 404 {
            isGone = true
        } catch {
            errorMessage = ErrorMessages.message(for: error)
        }
        isLoading = false
    }

    // Returning from the reading browser or another screen: pick up changed
    // settings, tags and read state without replacing the visible rows with a
    // spinner.
    func refreshAfterReturn() async {
        if let next = try? await APIClient.shared.getSubscription(subscriptionId) {
            subscription = next
        }
        allTags = (try? await APIClient.shared.listTags()) ?? allTags
        if let settings = try? await APIClient.shared.getSettings() {
            openInBrowserByDefault = settings.openInBrowserByDefault
            markReadOnOpen = settings.markReadOnOpen
        }
        await reloadArticles()
    }

    func reloadArticles() async {
        invalidateArticleRequests()
        let currentGeneration = articleGeneration
        do {
            let result = try await APIClient.shared.listArticles(filters: filters)
            guard articleGeneration == currentGeneration else { return }
            newArticleBaseline = result.latestArticleId.map { (filters, $0) }
            hasNewArticles = false
            articles = result.articles
            nextCursor = result.nextCursor
            errorMessage = nil
        } catch {
            if articleGeneration == currentGeneration {
                errorMessage = ErrorMessages.message(for: error)
            }
        }
    }

    func loadMore() async {
        guard let cursor = nextCursor, !isLoadingMore else { return }
        let currentGeneration = articleGeneration
        isLoadingMore = true
        loadMoreError = nil
        do {
            let result = try await APIClient.shared.listArticles(filters: filters, cursor: cursor)
            guard articleGeneration == currentGeneration else { return }
            articles = appendingArticlePage(result.articles, to: articles)
            nextCursor = result.nextCursor
        } catch {
            if articleGeneration == currentGeneration {
                loadMoreError = ErrorMessages.message(for: error)
            }
        }
        if articleGeneration == currentGeneration { isLoadingMore = false }
    }

    func checkForNewArticles() async {
        guard !isLoading, !isRefreshingFeed, !isMarkingAllRead,
              let baseline = newArticleBaseline, baseline.filters == filters else { return }
        let currentGeneration = articleGeneration
        guard let result = try? await APIClient.shared.listArticles(filters: baseline.filters, checkNew: true, afterId: baseline.id),
              !Task.isCancelled, articleGeneration == currentGeneration, baseline.filters == filters else { return }
        hasNewArticles = (result.latestArticleId ?? 0) > baseline.id
    }

    private func invalidateArticleRequests() {
        articleGeneration += 1
        if newArticleBaseline?.filters != filters { hasNewArticles = false }
        isLoadingMore = false
        loadMoreError = nil
    }

    // Apply the change before the request so the row answers the tap at once;
    // the response then confirms it, and a failure puts the old state back.
    // Opening an article from the list marks it read when the user wants that.
    // The row stays where it is, so the list does not shift under the reader.
    func markOpened(_ article: ArticleListItem) {
        guard markReadOnOpen, !article.userState.isRead else { return }
        Task { await patchState(article.id, isRead: true, keepInList: true) }
    }

    // `keepInList` leaves the row in place even when the filter would hide it.
    func patchState(_ articleId: Int, isRead: Bool? = nil, inReadingList: Bool? = nil, isBookmarked: Bool? = nil, keepInList: Bool = false) async {
        guard isRead != nil || inReadingList != nil || isBookmarked != nil,
              !pendingArticles.contains(articleId),
              let originalIndex = articles.firstIndex(where: { $0.id == articleId }) else { return }
        let article = articles[originalIndex]
        let requestFilters = filters
        pendingArticles.insert(articleId)
        defer { pendingArticles.remove(articleId) }
        errorMessage = nil
        let before = article.userState
        applyState(before.applying(isRead: isRead, inReadingList: inReadingList, isBookmarked: isBookmarked), to: articleId, keepInList: keepInList)
        do {
            let state: ArticleUserState
            if let isRead {
                state = try await APIClient.shared.setArticleRead(articleId, isRead: isRead)
            } else if let inReadingList {
                state = try await APIClient.shared.setReadingListMembership(articleId, active: inReadingList)
            } else if let isBookmarked {
                state = try await APIClient.shared.setBookmarkMembership(articleId, active: isBookmarked)
            } else {
                return
            }
            if requestFilters == filters { applyState(state, to: articleId, keepInList: keepInList) }
        } catch {
            if requestFilters == filters {
                if let index = articles.firstIndex(where: { $0.id == articleId }) {
                    articles[index].userState = before
                } else {
                    articles.insert(article, at: min(originalIndex, articles.count))
                }
                errorMessage = ErrorMessages.message(for: error)
            }
        }
    }

    private func applyState(_ state: ArticleUserState, to articleId: Int, keepInList: Bool = false) {
        guard let index = articles.firstIndex(where: { $0.id == articleId }) else { return }
        withAnimation(.easeOut(duration: 0.2)) {
            if keepInList || readFilter == nil || state.isRead == readFilter {
                articles[index].userState = state
            } else {
                articles.remove(at: index)
            }
        }
    }

    func rename(to title: String) async {
        do {
            subscription = try await APIClient.shared.updateSubscription(subscriptionId, customTitle: title.isEmpty ? nil : title)
        } catch {
            errorMessage = ErrorMessages.message(for: error)
        }
    }

    func toggleTag(_ tagId: Int) async {
        guard let subscription else { return }
        var next = subscription.tagIds
        if let index = next.firstIndex(of: tagId) { next.remove(at: index) } else { next.append(tagId) }
        do {
            self.subscription = try await APIClient.shared.setSubscriptionTags(subscriptionId, tagIds: next)
        } catch {
            errorMessage = ErrorMessages.message(for: error)
        }
    }

    func markAllRead() async {
        guard !isMarkingAllRead, let upToArticleId = markAllUpToArticleId else { return }
        isMarkingAllRead = true
        markAllReadNotice = nil
        errorMessage = nil
        defer { isMarkingAllRead = false }
        let previousArticles = articles
        let requestFilters = filters
        // Show the result at once; the reload below brings the server's order.
        withAnimation(.easeOut(duration: 0.2)) {
            if readFilter == false {
                articles = []
            } else {
                for index in articles.indices { articles[index].userState.isRead = true }
            }
        }
        do {
            let result = try await APIClient.shared.markAllRead(subscriptionId, upToArticleId: upToArticleId)
            subscription?.unreadCount = result.unreadCount
            await reloadArticles()
            markAllReadNotice = L10n.string("既読への変更が完了しました。")
        } catch {
            if requestFilters == filters {
                articles = restoringArticleReadStates(articles, from: previousArticles, restoreHidden: requestFilters.read == false)
                errorMessage = ErrorMessages.message(for: error)
            }
        }
    }

    func unsubscribe() async -> Bool {
        do {
            try await APIClient.shared.deleteSubscription(subscriptionId)
            return true
        } catch {
            errorMessage = ErrorMessages.message(for: error)
            return false
        }
    }

    func retryInitialFetch() async {
        do {
            subscription = try await APIClient.shared.retryInitialFetch(subscriptionId)
            FiloAnalytics.track("retry_feed_fetch", parameters: ["subscription_id": subscriptionId])
        } catch {
            errorMessage = ErrorMessages.message(for: error)
        }
    }

    @Published var isRefreshingFeed = false
    @Published var refreshNotice: String?

    // A new subscription fetches its first articles in the background. Follow
    // it so the screen shows the result without the user having to reload.
    func followInitialFetch() async {
        guard subscription?.initialFetchStatus == "fetching" else { return }
        // The job gives up long before this; stop rather than poll a lost job forever.
        for _ in 0 ..< 60 {
            do { try await Task.sleep(for: .seconds(3)) } catch { return }
            guard let next = try? await APIClient.shared.getSubscription(subscriptionId),
                  next.initialFetchStatus != "fetching" else { continue }
            subscription = next
            await APIClient.shared.invalidateFeedData()
            await reloadArticles()
            return
        }
    }

    // Wait for this feed's job before reloading its metadata and articles.
    func refreshFeedAndReload() async {
        guard let feedId = subscription?.feed.id, !isRefreshingFeed else { return }
        isRefreshingFeed = true
        refreshNotice = nil
        do {
            let result = try await APIClient.shared.refreshFeed(feedId, waitForCompletion: true)
            FiloAnalytics.track("refresh_feed", parameters: ["feed_id": feedId])
            refreshNotice = result.notice
        } catch {
            refreshNotice = ErrorMessages.message(for: error)
        }
        subscription = (try? await APIClient.shared.getSubscription(subscriptionId)) ?? subscription
        await reloadArticles()
        isRefreshingFeed = false
    }
}

struct SubscriptionDetailScreen: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var isListVisible = false
    @State private var isLoadingNewArticles = false
    @StateObject private var model: SubscriptionDetailViewModel
    @ObservedObject private var translations = TitleTranslationStore.shared
    let onOpenArticle: (ArticleListItem) -> Void
    let onSelectTag: (Int) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var scrollToTopToken = 0
    @State private var didLoad = false
    @State private var showRename = false
    @State private var renameText = ""
    @State private var showUnsubscribeConfirm = false
    @State private var showMarkAllConfirm = false
    @State private var showFeedUrl = false
    @State private var selectedArticleIndex: Int?
    @State private var visibleArticleIds: Set<Int> = []
    @State private var showShortcutHelp = false
    @FocusState private var isKeyboardFocused: Bool

    init(
        subscriptionId: Int,
        onOpenArticle: @escaping (ArticleListItem) -> Void = { _ in },
        onSelectTag: @escaping (Int) -> Void = { _ in },
    ) {
        _model = StateObject(wrappedValue: SubscriptionDetailViewModel(subscriptionId: subscriptionId))
        self.onOpenArticle = onOpenArticle
        self.onSelectTag = onSelectTag
    }

    var body: some View {
        screen
            .alert("購読名を変更", isPresented: $showRename) {
                TextField("空欄でフィード名に戻す", text: $renameText)
                Button("変更") { Task { await model.rename(to: renameText.trimmingCharacters(in: .whitespaces)) } }
                Button("キャンセル", role: .cancel) {}
            }
            .alert("フィードURL", isPresented: $showFeedUrl) {
                Button("コピー") { UIPasteboard.general.string = model.subscription?.feed.feedUrl }
                Button("閉じる", role: .cancel) {}
            } message: {
                Text(model.subscription?.feed.feedUrl ?? "")
            }
            .confirmationDialog(Text(verbatim: markAllConfirmTitle), isPresented: $showMarkAllConfirm, titleVisibility: .visible) {
                Button("すべて既読にする") { Task { await model.markAllRead() } }
            }
            .confirmationDialog("この購読を解除しますか？ブックマークした記事は残ります。", isPresented: $showUnsubscribeConfirm, titleVisibility: .visible) {
                Button("購読解除", role: .destructive) {
                    Task {
                        if await model.unsubscribe() { dismiss() }
                    }
                }
            }
    }

    private var markAllConfirmTitle: String {
        L10n.format("「%@」の記事をすべて既読にしますか？", model.subscription?.displayTitle ?? "")
    }

    private var screen: some View {
        Group {
            if model.isGone {
                FiloPage("購読が見つかりません", showsBack: true) {
                    FiloEmptyState(icon: .rss, message: "この購読は削除されたか、表示できません。") {
                        FiloButton("購読一覧へ戻る") { dismiss() }
                    }
                }
            } else {
                FiloPage(model.subscription?.displayTitle ?? "", showsBack: true) {
                    if model.subscription != nil { headerActions }
                } content: {
                    contentList.overlay(alignment: .top) {
                        if model.hasNewArticles {
                            FiloButton("新着記事があります", icon: .refresh, kind: .primary) {
                                guard !isLoadingNewArticles else { return }
                                isLoadingNewArticles = true
                                Task {
                                    defer { isLoadingNewArticles = false }
                                    await model.reloadArticles()
                                    guard !model.hasNewArticles, model.errorMessage == nil else { return }
                                    scrollToTopToken += 1
                                }
                            }
                            .disabled(isLoadingNewArticles || model.isLoading || model.isRefreshingFeed || model.isMarkingAllRead)
                            .padding(.top, 12)
                        }
                    }
                }
            }
        }
        .focusable()
        .focused($isKeyboardFocused)
        .focusEffectDisabled()
        .onAppear { isKeyboardFocused = true }
        .onKeyPress(keys: [KeyEquivalent("j"), .downArrow, KeyEquivalent("k"), .upArrow], phases: [.down, .repeat]) { press in
            guard press.modifiers.isEmpty else { return .ignored }
            moveSelection(press.key == .downArrow || press.key == KeyEquivalent("j") ? 1 : -1)
            return .handled
        }
        .background(shortcutButtons)
        .sheet(isPresented: $showShortcutHelp) { ShortcutHelpView() }
        .task {
            if !didLoad {
                await model.load()
                if !Task.isCancelled { didLoad = true }
            } else {
                await model.refreshAfterReturn()
            }
        }
        .task(id: model.subscription?.initialFetchStatus) { await model.followInitialFetch() }
        // Checks only while this list is on screen: a screen pushed above it
        // (settings, the reading browser) stops the 30-second API polling.
        .onAppear { isListVisible = true }
        .onDisappear { isListVisible = false }
        .task(id: scenePhase == .active && isListVisible) {
            guard scenePhase == .active, isListVisible else { return }
            while !Task.isCancelled {
                await model.checkForNewArticles()
                do { try await Task.sleep(for: .seconds(30)) } catch { return }
            }
        }
        .onChange(of: model.sort) { Task { await model.reloadArticles() } }
        .onChange(of: model.readFilter) { Task { await model.reloadArticles() } }
        .onChange(of: model.readOrder) { Task { await model.reloadArticles() } }
        // 翻訳トグルが ON の間は、表示された記事を翻訳対象にする
        .onChange(of: model.articles, initial: true) { translations.register(model.articles) }
        .onChange(of: model.articles) { _, articles in
            if let index = selectedArticleIndex { selectedArticleIndex = articles.isEmpty ? nil : min(index, articles.count - 1) }
        }
        .onChange(of: translations.isEnabled) { translations.register(model.articles) }
        .overlay(alignment: .bottom) {
            if let notice = model.markAllReadNotice ?? model.refreshNotice {
                FiloToast(message: notice)
            }
        }
        .animation(.easeOut(duration: 0.2), value: model.markAllReadNotice ?? model.refreshNotice)
        .task(id: model.markAllReadNotice) {
            guard model.markAllReadNotice != nil else { return }
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled else { return }
            model.markAllReadNotice = nil
        }
        .task(id: model.refreshNotice) {
            guard model.refreshNotice != nil else { return }
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            model.refreshNotice = nil
        }
    }

    @ViewBuilder
    private var headerActions: some View {
        FiloIconButton(.refresh, label: "このフィードを更新") {
            Task { await model.refreshFeedAndReload() }
        }
        .disabled(model.isRefreshingFeed)
        FiloIconButton(.checkAll, label: "すべて既読にする") {
            showMarkAllConfirm = true
        }
        .disabled(model.isMarkingAllRead || model.markAllUpToArticleId == nil)
        subscriptionActionsMenu
        ArticleListControls(readFilter: $model.readFilter, sort: $model.sort, readOrder: $model.readOrder)
    }

    private var contentList: some View {
        ScrollViewReader { proxy in
            List {
                Color.clear.frame(height: 0).id("articles-top").filoListRow()
                if let subscription = model.subscription {
                    statusBar(subscription).filoListRow()
                }
                if model.isRefreshingFeed {
                    FiloSpinner(label: "フィードを更新しています…").filoListRow()
                }
                if let error = model.errorMessage {
                    FiloErrorBox(message: error) { Task { await model.load() } }
                        .padding(.horizontal, FiloMetrics.gutter)
                        .padding(.top, 16)
                        .filoListRow()
                }
                if model.isLoading {
                    FiloSpinner().filoListRow()
                } else if model.articles.isEmpty {
                    Group {
                        if model.subscription?.initialFetchStatus == "fetching" {
                            FiloEmptyState(icon: .refresh, message: "記事を取得しています…")
                        } else if let readFilter = model.readFilter {
                            FiloEmptyState(icon: .sliders, message: readFilter ? "既読の記事はありません。" : "未読の記事はありません。") {
                                FiloButton("絞り込みを解除") { model.readFilter = nil }
                            }
                        } else {
                            FiloEmptyState(icon: .inbox, message: "表示できる記事がありません。")
                        }
                    }
                    .filoListRow()
                } else {
                    ForEach(Array(model.articles.enumerated()), id: \.element.id) { index, article in
                        ArticleRowView(
                            article: article,
                            selected: selectedArticle?.id == article.id,
                            showFeed: false,
                            onOpen: { open(article, external: false) },
                            onOpenedInBrowser: { model.markOpened(article) },
                            onToggleRead: {
                                Task { await model.patchState(article.id, isRead: !article.userState.isRead) }
                            },
                            onToggleReadingList: {
                                Task { await model.patchState(article.id, inReadingList: !article.userState.inReadingList) }
                            },
                            onToggleBookmark: {
                                Task { await model.patchState(article.id, isBookmarked: !article.userState.isBookmarked) }
                            },
                        )
                        .filoListRow()
                        .id(article.id)
                        .onAppear { visibleArticleIds.insert(article.id) }
                        .task(id: model.loadMoreError == nil && index >= model.articles.count - 4 ? model.nextCursor : nil) {
                            guard model.loadMoreError == nil, index >= model.articles.count - 4 else { return }
                            Task { await model.loadMore() }
                        }
                        .onDisappear { visibleArticleIds.remove(article.id) }
                    }
                    if model.isLoadingMore {
                        FiloSpinner().filoListRow()
                    }
                    if let error = model.loadMoreError {
                        FiloErrorBox(message: error) { Task { await model.loadMore() } }
                            .padding(FiloMetrics.gutter)
                            .filoListRow()
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(FiloPalette.background)
            .environment(\.defaultMinListRowHeight, 0)
            .refreshable { await model.refreshFeedAndReload() }
            .onChange(of: selectedArticleIndex) { _, index in
                if let index, model.articles.indices.contains(index) {
                    withAnimation(.easeInOut(duration: 0.15)) { proxy.scrollTo(model.articles[index].id, anchor: .center) }
                }
            }
            .onChange(of: scrollToTopToken) { proxy.scrollTo("articles-top", anchor: .top) }
        }
    }

    private var selectedArticle: ArticleListItem? {
        guard let index = selectedArticleIndex, model.articles.indices.contains(index) else { return nil }
        return model.articles[index]
    }

    private func moveSelection(_ offset: Int) {
        guard !model.articles.isEmpty else { return }
        let visible = selectedArticleIndex.map { model.articles.indices.contains($0) && visibleArticleIds.contains(model.articles[$0].id) } ?? false
        let start = visible ? selectedArticleIndex! : model.articles.firstIndex(where: { visibleArticleIds.contains($0.id) }) ?? 0
        selectedArticleIndex = min(max(visible ? start + offset : start, 0), model.articles.count - 1)
    }

    private func openSelected(external: Bool) {
        guard let article = keyboardArticle() else { return }
        open(article, external: external)
    }

    private func open(_ article: ArticleListItem, external: Bool) {
        guard let url = safeHttpURL(article.canonicalUrl) else { return }
        model.markOpened(article)
        if external || model.openInBrowserByDefault { openURL(url) } else { onOpenArticle(article) }
    }

    private func keyboardArticle() -> ArticleListItem? {
        guard !model.articles.isEmpty else { return nil }
        let index = min(selectedArticleIndex ?? 0, model.articles.count - 1)
        selectedArticleIndex = index
        return model.articles[index]
    }

    private var shortcutButtons: some View {
        VStack(spacing: 0) {
            Button("", action: { openSelected(external: false) }).keyboardShortcut(.return, modifiers: [])
            Button("", action: { openSelected(external: false) }).keyboardShortcut("o", modifiers: [])
            Button("", action: { openSelected(external: true) }).keyboardShortcut("v", modifiers: [])
            Button("", action: { if let article = keyboardArticle() { Task { await model.patchState(article.id, isRead: !article.userState.isRead) } } }).keyboardShortcut("m", modifiers: [])
            Button("", action: { if let article = keyboardArticle() { Task { await model.patchState(article.id, inReadingList: !article.userState.inReadingList) } } }).keyboardShortcut("s", modifiers: [])
            Button("", action: { if let article = keyboardArticle() { Task { await model.patchState(article.id, isBookmarked: !article.userState.isBookmarked) } } }).keyboardShortcut("b", modifiers: [])
            Button("", action: { Task { await model.refreshFeedAndReload() } }).keyboardShortcut("r", modifiers: [])
            Button("", action: { if model.markAllUpToArticleId != nil { showMarkAllConfirm = true } }).keyboardShortcut("a", modifiers: [.shift])
            Button("", action: { showShortcutHelp = true }).keyboardShortcut("?", modifiers: [])
        }
        .frame(width: 1, height: 1)
        .opacity(0)
        .accessibilityHidden(true)
    }

    private var subscriptionActionsMenu: some View {
        Menu {
            Button {
                renameText = model.subscription?.customTitle ?? ""
                showRename = true
            } label: {
                Label { Text("名前を変更") } icon: { Image(filoIcon: .pencil) }
            }
            if let siteUrl = safeHttpURL(model.subscription?.feed.siteUrl) {
                Button { openURL(siteUrl) } label: {
                    Label { Text("サイトを開く") } icon: { Image(filoIcon: .externalLink) }
                }
            }
            if model.subscription?.feed.feedUrl != nil {
                Button { showFeedUrl = true } label: {
                    Label { Text("フィードURLを表示") } icon: { Image(filoIcon: .rss) }
                }
            }
            Divider()
            Button(role: .destructive) { showUnsubscribeConfirm = true } label: {
                Label { Text("購読解除") } icon: { Image(filoIcon: .trash) }
            }
        } label: {
            FiloIconLabel(.more)
        }
        .tint(FiloPalette.text)
        .accessibilityLabel(Text(localized: "購読の操作"))
    }

    // Health, assigned tags and the tag editor on one quiet line under the
    // header (web: the bar above the article rows).
    private func statusBar(_ subscription: Subscription) -> some View {
        FlowLayout(spacing: 8) {
            SubscriptionHealthView(subscription: subscription)
                .frame(minHeight: FiloMetrics.controlHeightSmall)
            if subscription.initialFetchStatus == "failed" {
                FiloButton("初回取得を再試行", small: true) { Task { await model.retryInitialFetch() } }
            } else if subscription.feedHealthStatus == "paused" {
                FiloButton("更新を再開", small: true) { Task { await model.refreshFeedAndReload() } }
                    .disabled(model.isRefreshingFeed)
            }
            ForEach(model.allTags.filter { subscription.tagIds.contains($0.id) }) { tag in
                FiloChip(label: tag.name, isOn: false, localize: false) { onSelectTag(tag.id) }
            }
            TagPicker(tags: model.allTags, selectedIds: subscription.tagIds, variant: .button) { tagId in
                Task { await model.toggleTag(tagId) }
            }
        }
        .padding(.horizontal, FiloMetrics.gutter)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottom) { FiloDivider() }
    }
}

// Checklist menu for assigning tags to one subscription. An icon button in
// dense lists and a labelled button on the detail screen, like the web.
struct TagPicker: View {
    enum Variant { case icon, button }

    let tags: [Tag]
    let selectedIds: [Int]
    var variant: Variant = .icon
    let onToggle: (Int) -> Void

    var body: some View {
        if !tags.isEmpty {
            Menu {
                ForEach(tags) { tag in
                    Toggle(tag.name, isOn: Binding(
                        get: { selectedIds.contains(tag.id) },
                        set: { _ in onToggle(tag.id) },
                    ))
                }
            } label: {
                switch variant {
                case .icon:
                    FiloIconLabel(.tag, size: 16)
                case .button:
                    FiloButtonLabel(title: "タグを編集", icon: .tag, small: true)
                        .filoFont(13, .medium)
                        .foregroundStyle(FiloPalette.text)
                        .padding(.horizontal, 10)
                        .frame(minHeight: FiloMetrics.controlHeightSmall)
                        .background(RoundedRectangle(cornerRadius: FiloMetrics.radiusSmall).fill(FiloPalette.surface))
                        .overlay(RoundedRectangle(cornerRadius: FiloMetrics.radiusSmall).strokeBorder(FiloPalette.border, lineWidth: 1))
                }
            }
            .menuActionDismissBehavior(.disabled)
            .tint(FiloPalette.text)
            .accessibilityLabel(Text(localized: "タグを編集"))
        }
    }
}
