import SwiftUI

// MARK: - Articles list (startup screen)

@MainActor
final class ArticlesViewModel: ObservableObject {
    @Published var articles: [ArticleListItem] = []
    @Published var nextCursor: String?
    @Published var hasNewArticles = false
    @Published private var newArticleBaseline: (filters: ArticleListFilters, id: Int)?
    // "Mark all as read" covers what this list has loaded, never what arrived after.
    var markAllUpToArticleId: Int? {
        guard let newArticleBaseline, newArticleBaseline.filters == filters else { return nil }
        return newArticleBaseline.id
    }
    @Published var isLoading = false
    @Published var isLoadingMore = false
    @Published var errorMessage: String?
    @Published var loadMoreError: String?
    @Published var tags: [Tag] = []
    @Published var subscriptions: [Subscription] = []
    @Published var unreadCounts = UnreadCounts(allArticles: 0, readingList: 0)

    @Published var selectedTagId: Int? {
        didSet { if selectedTagId != oldValue { invalidateArticleRequests() } }
    }
    @Published var readFilter: Bool? {
        didSet { if readFilter != oldValue { invalidateArticleRequests() } }
    }
    @Published var sort = "published_at_desc" {
        didSet {
            if !applyingDefaultSort { selectedSort = sort }
            if sort != oldValue { invalidateArticleRequests() }
        }
    }
    @Published var readOrder = "unread_first" {
        didSet { if readOrder != oldValue { invalidateArticleRequests() } }
    }
    @Published var readingListOnly = false {
        didSet { if readingListOnly != oldValue { invalidateArticleRequests() } }
    }
    @Published var bookmarkedOnly = false {
        didSet { if bookmarkedOnly != oldValue { invalidateArticleRequests() } }
    }
    @Published var settings: UserSettings?
    @Published var isMarkingAllRead = false
    @Published var markAllReadNotice: String?

    private var articleGeneration = 0
    private var pendingArticles = Set<Int>()
    private var loadGeneration = 0
    private var selectedSort: String?
    private var applyingDefaultSort = false

    var viewTitle: String {
        if let tagId = selectedTagId, let tag = tags.first(where: { $0.id == tagId }) {
            return tag.name
        }
        // A localization key (or the tag name); the header resolves it.
        if readingListOnly { return "リーディングリスト" }
        if bookmarkedOnly { return "ブックマーク" }
        return "全ての記事"
    }

    private var filters: ArticleListFilters {
        ArticleListFilters(
            subscriptionId: nil,
            tagId: selectedTagId,
            read: readFilter,
            readingList: readingListOnly ? true : nil,
            bookmarked: bookmarkedOnly ? true : nil,
            sort: sort,
            readOrder: readOrder
        )
    }

    // Screens above this one change settings, tags and subscriptions, and
    // articles read there change the counts. Bring the shell back in step.
    func refreshAppData() async {
        guard let bootstrap = try? await APIClient.shared.getBootstrap() else { return }
        tags = bootstrap.tags
        subscriptions = bootstrap.subscriptions
        unreadCounts = bootstrap.unreadCounts
        settings = bootstrap.settings
        applyingDefaultSort = true
        sort = selectedSort ?? bootstrap.settings.articleSortOrder
        applyingDefaultSort = false
    }

    func load() async {
        loadGeneration += 1
        let currentLoadGeneration = loadGeneration
        invalidateArticleRequests()
        var currentArticleGeneration = articleGeneration
        isLoading = true
        errorMessage = nil
        do {
            let loadedBootstrap = try? await APIClient.shared.getBootstrap()
            guard loadGeneration == currentLoadGeneration else { return }
            if let loadedBootstrap {
                tags = loadedBootstrap.tags
                subscriptions = loadedBootstrap.subscriptions
                unreadCounts = loadedBootstrap.unreadCounts
                settings = loadedBootstrap.settings
                applyingDefaultSort = true
                sort = selectedSort ?? loadedBootstrap.settings.articleSortOrder
                applyingDefaultSort = false
            }
            // 起動時にサーバー設定のテーマを描画へ反映する (他端末での変更を取り込む)
            if let settings { ThemeManager.shared.theme = settings.theme }
            currentArticleGeneration = articleGeneration
            let result = try await APIClient.shared.listArticles(filters: filters)
            if articleGeneration == currentArticleGeneration {
                newArticleBaseline = result.latestArticleId.map { (filters, $0) }
                hasNewArticles = false
                articles = result.articles
                nextCursor = result.nextCursor
            }
        } catch {
            if loadGeneration == currentLoadGeneration, articleGeneration == currentArticleGeneration {
                errorMessage = ErrorMessages.message(for: error)
            }
        }
        if loadGeneration == currentLoadGeneration { isLoading = false }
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

    @Published var isRefreshingFeeds = false
    @Published var refreshNotice: String?

    // Wait for queued feed fetches before reloading the visible articles.
    func refreshFeedsAndReload() async {
        guard !isRefreshingFeeds else { return }
        FiloAnalytics.track("refresh_feeds")
        isRefreshingFeeds = true
        refreshNotice = nil
        do {
            let result = try await APIClient.shared.refreshFeeds(force: false, waitForCompletion: true)
            refreshNotice = result.notice
        } catch {
            refreshNotice = ErrorMessages.message(for: error)
        }
        await reloadArticles()
        subscriptions = (try? await APIClient.shared.listSubscriptions()) ?? subscriptions
        await refreshUnreadCounts()
        isRefreshingFeeds = false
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
        guard !isLoading, !isRefreshingFeeds, !isMarkingAllRead,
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

    func selectView(tagId: Int? = nil, readingList: Bool = false, bookmarked: Bool = false) {
        selectedTagId = tagId
        readingListOnly = readingList
        bookmarkedOnly = bookmarked
    }

    // 表示中スコープ(全購読 or 選択タグ配下)の既読カーソルを一括前進させる
    func markAllRead() async -> Bool {
        guard !isMarkingAllRead, let upToArticleId = markAllUpToArticleId else { return false }
        isMarkingAllRead = true
        markAllReadNotice = nil
        errorMessage = nil
        defer { isMarkingAllRead = false }
        FiloAnalytics.track("mark_all_articles_read")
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
            _ = try await APIClient.shared.markAllArticlesRead(upToArticleId: upToArticleId, tagId: selectedTagId)
            await reloadArticles()
            subscriptions = (try? await APIClient.shared.listSubscriptions()) ?? subscriptions
            await refreshUnreadCounts()
            markAllReadNotice = L10n.string("既読への変更が完了しました。")
            return true
        } catch {
            if requestFilters == filters {
                articles = restoringArticleReadStates(articles, from: previousArticles, restoreHidden: requestFilters.read == false)
                errorMessage = ErrorMessages.message(for: error)
            }
            return false
        }
    }

    func removeReadArticlesFromReadingList() async {
        FiloAnalytics.track("remove_read_articles_from_reading_list")
        do {
            let result = try await APIClient.shared.removeReadArticlesFromReadingList()
            await reloadArticles()
            await refreshUnreadCounts()
            markAllReadNotice = result.removedCount > 0
                ? L10n.format("%ld件の既読記事を削除しました。", result.removedCount)
                : L10n.string("削除できる既読記事はありません。")
        } catch {
            errorMessage = ErrorMessages.message(for: error)
        }
    }

    // Apply the change before the request so the row answers the tap at once;
    // the response then confirms it, and a failure puts the old state back.
    // Opening an article from the list marks it read when the user wants that.
    // The row stays where it is, so the list does not shift under the reader.
    func markOpened(_ article: ArticleListItem) {
        guard settings?.markReadOnOpen == true, !article.userState.isRead else { return }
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
        let before = article.userState
        let optimistic = before.applying(isRead: isRead, inReadingList: inReadingList, isBookmarked: isBookmarked)
        let subscriptionIds = article.subscriptionContext.subscriptionIds
        if let isRead {
            FiloAnalytics.track(isRead ? "mark_article_read" : "mark_article_unread", parameters: ["article_id": articleId])
        } else if let inReadingList {
            FiloAnalytics.track(inReadingList ? "add_to_reading_list" : "remove_from_reading_list", parameters: ["article_id": articleId])
        } else if let isBookmarked {
            FiloAnalytics.track(isBookmarked ? "add_to_wishlist" : "remove_from_wishlist", parameters: ["article_id": articleId])
        }
        applyState(optimistic, to: articleId, keepInList: keepInList)
        applyUnreadDelta(before: before, after: optimistic, subscriptionIds: subscriptionIds)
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
            applyUnreadDelta(before: optimistic, after: state, subscriptionIds: subscriptionIds)
        } catch {
            if requestFilters == filters {
                if let index = articles.firstIndex(where: { $0.id == articleId }) {
                    articles[index].userState = before
                } else {
                    articles.insert(article, at: min(originalIndex, articles.count))
                }
                errorMessage = ErrorMessages.message(for: error)
            }
            applyUnreadDelta(before: optimistic, after: before, subscriptionIds: subscriptionIds)
        }
    }

    private func applyState(_ state: ArticleUserState, to articleId: Int, keepInList: Bool = false) {
        guard let index = articles.firstIndex(where: { $0.id == articleId }) else { return }
        let remainsInList = keepInList || (!readingListOnly || state.inReadingList)
            && (!bookmarkedOnly || state.isBookmarked)
            && (readFilter == nil || state.isRead == readFilter)
        withAnimation(.easeOut(duration: 0.2)) {
            if remainsInList {
                articles[index].userState = state
            } else {
                articles.remove(at: index)
            }
        }
    }

    private func applyUnreadDelta(before: ArticleUserState, after: ArticleUserState, subscriptionIds: [Int]) {
        let beforeUnread = before.isRead ? 0 : 1
        let afterUnread = after.isRead ? 0 : 1
        let beforeReadingListUnread = (!before.isRead && before.inReadingList) ? 1 : 0
        let afterReadingListUnread = (!after.isRead && after.inReadingList) ? 1 : 0
        let allDelta = subscriptionIds.isEmpty ? 0 : afterUnread - beforeUnread
        let readingListDelta = afterReadingListUnread - beforeReadingListUnread
        unreadCounts.allArticles = max(0, unreadCounts.allArticles + allDelta)
        unreadCounts.readingList = max(0, unreadCounts.readingList + readingListDelta)
        guard allDelta != 0 else { return }
        // The sidebar's feed and tag counts follow the same read state.
        for index in subscriptions.indices where subscriptionIds.contains(subscriptions[index].id) {
            subscriptions[index].unreadCount = max(0, subscriptions[index].unreadCount + allDelta)
        }
    }

    func refreshUnreadCounts() async {
        unreadCounts = (try? await APIClient.shared.getUnreadCounts()) ?? unreadCounts
    }

}

struct ArticlesScreen: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var isListVisible = false
    @State private var isLoadingNewArticles = false
    @Binding var path: NavigationPath
    @ObservedObject var model: ArticlesViewModel
    @ObservedObject private var translations = TitleTranslationStore.shared
    @Environment(\.openURL) private var openURL
    @State private var showRemoveReadConfirm = false
    @State private var showMarkAllConfirm = false
    @State private var selectedArticleIndex: Int? = nil
    @State private var listScrollPosition: Int? = nil
    @State private var scrollToTopToken = 0
    @State private var visibleArticleIds: Set<Int> = []
    @State private var viewedArticleIds = ""
    @State private var didLoad = false
    @State private var showShortcutHelp = false
    @FocusState private var isKeyboardFocused: Bool
    @Environment(\.filoIsDesktop) private var isDesktop

    var body: some View {
        FiloPage(model.viewTitle) {
            headerActions
        } content: {
            articleList
        }
        .focusable()
        .focused($isKeyboardFocused)
        .focusEffectDisabled()
        .onKeyPress(
            keys: [KeyEquivalent("j"), .downArrow, KeyEquivalent("k"), .upArrow],
            phases: [.down, .repeat]
        ) { press in
            guard press.modifiers.isEmpty else { return .ignored }
            if press.key == .downArrow || press.key == KeyEquivalent("j") {
                moveSelection(1)
            } else if press.key == .upArrow || press.key == KeyEquivalent("k") {
                moveSelection(-1)
            } else {
                return .ignored
            }
            return .handled
        }
        .confirmationDialog("既読の記事をリーディングリストから削除しますか？", isPresented: $showRemoveReadConfirm, titleVisibility: .visible) {
            Button("既読記事を削除", role: .destructive) { Task { await model.removeReadArticlesFromReadingList() } }
        }
        .confirmationDialog(
            Text(verbatim: L10n.format("「%@」の記事をすべて既読にしますか？", L10n.string(model.viewTitle))),
            isPresented: $showMarkAllConfirm,
            titleVisibility: .visible,
        ) {
            Button("すべて既読にする") { Task { await markAllReadAndResetList() } }
        }
        .onAppear {
            isKeyboardFocused = true
            // load() covers the first appearance. On every return, pick up what
            // the screens above changed without racing that load. The reading
            // screen marks articles read on the server, so the rows must reload too.
            if model.settings != nil {
                Task {
                    await model.refreshAppData()
                    await model.reloadArticles()
                }
            }
        }
        .task {
            if !didLoad {
                await model.load()
                if !Task.isCancelled { didLoad = true }
            }
            registerTitlesForTranslation()
            await translations.refreshLanguages()
        }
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
        .onChange(of: model.selectedTagId) { Task { await model.reloadArticles() } }
        .onChange(of: model.readFilter) { Task { await model.reloadArticles() } }
        .onChange(of: model.sort) { Task { await model.reloadArticles() } }
        .onChange(of: model.readOrder) { Task { await model.reloadArticles() } }
        .onChange(of: model.bookmarkedOnly) { Task { await model.reloadArticles() } }
        .onChange(of: model.readingListOnly) { Task { await model.reloadArticles() } }
        .onChange(of: model.articles) { _, articles in
            if let selectedArticleIndex {
                self.selectedArticleIndex = min(selectedArticleIndex, max(articles.count - 1, 0))
            }
            let ids = articles.map { String($0.id) }.joined(separator: ",")
            if !ids.isEmpty && ids != viewedArticleIds {
                viewedArticleIds = ids
                FiloAnalytics.track("view_item_list", parameters: ["item_list_name": "articles", "item_count": articles.count])
            }
        }
        // 翻訳トグルが ON の間は、表示された記事を翻訳対象にする
        .onChange(of: model.articles, initial: true) { registerTitlesForTranslation() }
        .onChange(of: translations.isEnabled) { registerTitlesForTranslation() }
        // 設定は articles より後に届くので、届いてから表示言語を入れ直す
        .onChange(of: model.settings) { registerTitlesForTranslation() }
        .background(shortcutButtons)
        .sheet(isPresented: $showShortcutHelp) { ShortcutHelpView() }
        .overlay(alignment: .bottom) {
            if let notice = notice {
                FiloToast(message: notice)
            }
        }
        .animation(.easeOut(duration: 0.2), value: notice)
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

    // The refresh waits for the feed jobs, so it says so until they settle.
    private var notice: String? {
        model.markAllReadNotice
            ?? (model.isRefreshingFeeds ? L10n.string("フィードを更新しています…") : model.refreshNotice)
    }

    @ViewBuilder
    private var headerActions: some View {
        if model.readingListOnly {
            let readingDisabled = model.articles.isEmpty
            if isDesktop {
                FiloButton("閲覧開始", icon: .bookOpen, small: true) {
                    path.append(AppRoute.readingSession(false))
                }
                .disabled(readingDisabled)
                FiloButton("読み上げ開始", icon: .play, kind: .primary, small: true) {
                    path.append(AppRoute.readingSession(true))
                }
                .disabled(readingDisabled)
                .padding(.trailing, 4)
            } else {
                FiloIconButton(.bookOpen, label: "閲覧開始") { path.append(AppRoute.readingSession(false)) }
                    .disabled(readingDisabled)
                FiloIconButton(.play, label: "読み上げ開始") { path.append(AppRoute.readingSession(true)) }
                    .disabled(readingDisabled)
            }
            FiloIconButton(.trash, label: "既読記事を削除") { showRemoveReadConfirm = true }
        }
        if !model.bookmarkedOnly && !model.readingListOnly {
            FiloIconButton(.refresh, label: "フィードを更新") {
                Task { await model.refreshFeedsAndReload() }
            }
            .disabled(model.isRefreshingFeeds)
            FiloIconButton(.checkAll, label: "すべて既読にする") {
                showMarkAllConfirm = true
            }
            .disabled(model.isMarkingAllRead || model.markAllUpToArticleId == nil)
        }
        ArticleListControls(readFilter: $model.readFilter, sort: $model.sort, readOrder: $model.readOrder)
    }

    private func registerTitlesForTranslation() {
        translations.configure(
            language: model.settings?.language ?? "ja",
            readableLanguages: model.settings?.readableLanguages ?? ["ja"],
        )
        // 準備画面の候補は「購読に実在する言語」
        translations.setCandidates(model.subscriptions)
        translations.register(model.articles)
    }

    private var articleList: some View {
        ScrollViewReader { proxy in
            List {
                articleSection
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(FiloPalette.background)
            .environment(\.defaultMinListRowHeight, 0)
            .refreshable { await model.refreshFeedsAndReload() }
            .overlay(alignment: .top) {
                if model.hasNewArticles {
                    FiloButton("新着記事があります", icon: .refresh, kind: .primary) {
                        guard !isLoadingNewArticles else { return }
                        isLoadingNewArticles = true
                        Task {
                            defer { isLoadingNewArticles = false }
                            await model.reloadArticles()
                            guard !model.hasNewArticles, model.errorMessage == nil else { return }
                            selectedArticleIndex = nil
                            listScrollPosition = nil
                            scrollToTopToken += 1
                            await model.refreshUnreadCounts()
                        }
                    }
                    .disabled(isLoadingNewArticles || model.isLoading || model.isRefreshingFeeds || model.isMarkingAllRead)
                    .padding(.top, 12)
                }
            }
            .scrollPosition(id: $listScrollPosition)
            .onChange(of: selectedArticleIndex) { _, index in
                guard let index, model.articles.indices.contains(index) else { return }
                withAnimation(.easeInOut(duration: 0.15)) {
                    proxy.scrollTo(model.articles[index].id, anchor: .center)
                }
            }
            .onChange(of: scrollToTopToken) { _, _ in
                guard let firstArticle = model.articles.first else { return }
                proxy.scrollTo(firstArticle.id, anchor: .top)
            }
        }
    }

    @ViewBuilder
    private var articleSection: some View {
        if model.isLoading, model.articles.isEmpty {
            FiloSpinner().filoListRow()
        } else {
            if let error = model.errorMessage {
                FiloErrorBox(message: error) { Task { await model.load() } }
                    .padding(FiloMetrics.gutter)
                    .filoListRow()
            }
            if model.articles.isEmpty && model.errorMessage == nil {
                emptyState.filoListRow()
            }
            ForEach(Array(model.articles.enumerated()), id: \.element.id) { index, article in
                ArticleRowView(
                    article: article,
                    selected: article.id == selectedArticle?.id,
                    onOpenFeed: article.subscriptionContext.subscriptionIds.first.map { subscriptionId in
                        { path.append(AppRoute.subscriptionDetail(subscriptionId)) }
                    },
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
                // Keyed by the cursor: a page without new rows keeps loading. The
                // inner task outlives the row when it scrolls away.
                .task(id: model.errorMessage == nil && model.loadMoreError == nil && index >= model.articles.count - 4 ? model.nextCursor : nil) {
                    guard model.errorMessage == nil, model.loadMoreError == nil, index >= model.articles.count - 4 else { return }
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

    private var selectedArticle: ArticleListItem? {
        guard let selectedArticleIndex, model.articles.indices.contains(selectedArticleIndex) else { return nil }
        return model.articles[selectedArticleIndex]
    }

    private func moveSelection(_ offset: Int) {
        guard !model.articles.isEmpty else { return }
        let selectedIsVisible = selectedArticleIndex.map { index in
            model.articles.indices.contains(index) && visibleArticleIds.contains(model.articles[index].id)
        } ?? false
        let startIndex = selectedIsVisible
            ? selectedArticleIndex!
            : model.articles.firstIndex(where: { visibleArticleIds.contains($0.id) })
                ?? model.articles.firstIndex(where: { $0.id == listScrollPosition })
                ?? 0
        let nextIndex = selectedIsVisible ? startIndex + offset : startIndex
        selectedArticleIndex = min(max(nextIndex, 0), model.articles.count - 1)
    }

    private func open(_ article: ArticleListItem, external: Bool) {
        FiloAnalytics.track("select_item", parameters: ["article_id": article.id])
        guard let url = safeHttpURL(article.canonicalUrl) else { return }
        model.markOpened(article)
        if external || model.settings?.openInBrowserByDefault == true {
            openURL(url)
        } else {
            path.append(AppRoute.readingArticle(ReadingSessionArticle(article)))
        }
    }

    private func openSelectedArticle(external: Bool) {
        guard let article = keyboardArticle() else { return }
        open(article, external: external)
    }

    private func keyboardArticle() -> ArticleListItem? {
        guard !model.articles.isEmpty else { return nil }
        let index = min(selectedArticleIndex ?? 0, model.articles.count - 1)
        selectedArticleIndex = index
        return model.articles[index]
    }

    private var shortcutButtons: some View {
        VStack(spacing: 0) {
            Button("", action: { openSelectedArticle(external: false) }).keyboardShortcut(.return, modifiers: [])
            Button("", action: { openSelectedArticle(external: false) }).keyboardShortcut("o", modifiers: [])
            Button("", action: { openSelectedArticle(external: true) }).keyboardShortcut("v", modifiers: [])
            Button("", action: {
                guard let article = keyboardArticle() else { return }
                Task { await model.patchState(article.id, isRead: !article.userState.isRead) }
            }).keyboardShortcut("m", modifiers: [])
            Button("", action: {
                guard let article = keyboardArticle() else { return }
                Task { await model.patchState(article.id, inReadingList: !article.userState.inReadingList) }
            }).keyboardShortcut("s", modifiers: [])
            Button("", action: {
                guard let article = keyboardArticle() else { return }
                Task { await model.patchState(article.id, isBookmarked: !article.userState.isBookmarked) }
            }).keyboardShortcut("b", modifiers: [])
            Button("", action: { Task { await model.refreshFeedsAndReload() } }).keyboardShortcut("r", modifiers: [])
            Button("", action: { if !model.bookmarkedOnly && !model.readingListOnly && model.markAllUpToArticleId != nil { showMarkAllConfirm = true } })
                .keyboardShortcut("a", modifiers: [.shift])
            Button("", action: { showShortcutHelp = true }).keyboardShortcut("?", modifiers: [])
        }
        .frame(width: 1, height: 1)
        .opacity(0)
        .accessibilityHidden(true)
    }

    private func markAllReadAndResetList() async {
        guard await model.markAllRead() else { return }
        selectedArticleIndex = nil
        listScrollPosition = nil
        scrollToTopToken += 1
    }

    @ViewBuilder
    private var emptyState: some View {
        let hasFilter = model.selectedTagId != nil || model.readFilter != nil || model.readingListOnly || model.bookmarkedOnly
        if model.subscriptions.isEmpty && !hasFilter {
            FiloEmptyState(icon: .rss, message: "まだ購読がありません。") {
                FiloButton("フィードを追加", kind: .primary) { path.append(AppRoute.addFeed) }
            }
        } else if model.readFilter == nil,
                  !model.readingListOnly,
                  !model.bookmarkedOnly,
                  relevantSubscriptions.contains(where: { $0.initialFetchStatus == "fetching" }) {
            FiloEmptyState(icon: .refresh, message: "記事を取得しています…") {
                FiloButton("更新") { Task { await model.reloadArticles() } }
            }
        } else if let readFilter = model.readFilter {
            FiloEmptyState(icon: .sliders, message: readFilter ? "既読の記事はありません。" : "未読の記事はありません。") {
                FiloButton("絞り込みを解除") { model.readFilter = nil }
            }
        } else if model.readingListOnly {
            FiloEmptyState(icon: .playlist, message: "リーディングリストに保存した記事はありません。") {
                FiloButton("全ての記事") { model.selectView() }
            }
        } else if model.bookmarkedOnly {
            FiloEmptyState(icon: .bookmark, message: "ブックマークした記事はありません。")
        } else {
            FiloEmptyState(icon: .inbox, message: "表示できる記事がありません。")
        }
    }

    private var relevantSubscriptions: [Subscription] {
        guard let tagId = model.selectedTagId else { return model.subscriptions }
        return model.subscriptions.filter { $0.tagIds.contains(tagId) }
    }
}

struct ShortcutHelpView: View {
    @Environment(\.dismiss) private var dismiss

    // Keys and descriptions share one localized string, split at the gap.
    private let shortcuts = [
        "J / ↓  次の記事",
        "K / ↑  前の記事",
        "Enter / O  記事を開く",
        "V  元記事を開く",
        "M  既読／未読",
        "S  リーディングリスト",
        "B  ブックマーク",
        "R  更新",
        "Shift+A  すべて既読",
        "?  この一覧",
    ].map { entry -> (key: String, label: String) in
        let localized = L10n.string(entry)
        guard let gap = localized.range(of: "  ") else { return (localized, "") }
        return (String(localized[..<gap.lowerBound]), String(localized[gap.upperBound...]))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(localized: "ショートカット")
                    .filoFont(16, .bold)
                Spacer()
                FiloIconButton(.close, label: "閉じる") { dismiss() }
                    .padding(.trailing, -8)
            }
            Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 6) {
                ForEach(shortcuts, id: \.key) { shortcut in
                    GridRow {
                        Text(verbatim: shortcut.key)
                            .filoFont(14, .medium)
                            .monospacedDigit()
                        Text(verbatim: shortcut.label)
                            .filoFont(14)
                            .foregroundStyle(FiloPalette.muted)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .foregroundStyle(FiloPalette.text)
        .padding(20)
        .presentationDetents([.medium])
        .presentationBackground(FiloPalette.surface)
    }
}
