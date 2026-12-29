import Foundation

struct FeedSummary: Codable, Hashable {
    let id: Int
    let title: String
    var siteUrl: String?
    var feedUrl: String?
    var language: String?
    var latestPublishedAt: String?
}

struct Subscription: Codable, Identifiable, Hashable {
    let id: Int
    var customTitle: String?
    var unreadCount: Int
    var sortOrder: Int
    var initialFetchStatus: String
    var initialFetchErrorCode: String?
    var feedHealthStatus: String
    var feed: FeedSummary
    var tagIds: [Int]
    var createdAt: String
    var updatedAt: String

    var displayTitle: String { customTitle ?? feed.title }
}

struct MarkAllReadResult: Codable, Hashable {
    var lastReadArticleId: Int?
    var unreadCount: Int
    var updatedAt: String?
}

struct MarkAllArticlesReadResult: Codable, Hashable {
    var updatedFeeds: Int
}

struct RemoveReadArticlesResult: Codable, Hashable {
    var removedCount: Int
}

struct UnreadCounts: Codable, Hashable {
    var allArticles: Int
    var readingList: Int
}

struct BootstrapData: Codable, Hashable {
    var tags: [Tag]
    var subscriptions: [Subscription]
    var settings: UserSettings
    var unreadCounts: UnreadCounts
}

struct Tag: Codable, Identifiable, Hashable {
    let id: Int
    var name: String
    var color: String?
    var sortOrder: Int
    var subscriptionCount: Int
    var createdAt: String
    var updatedAt: String
}

struct ArticleUserState: Codable, Hashable {
    var isRead: Bool
    var inReadingList: Bool
    var isBookmarked: Bool

    // The state a list shows while the matching request is still in flight.
    func applying(isRead: Bool?, inReadingList: Bool?, isBookmarked: Bool?) -> ArticleUserState {
        ArticleUserState(
            isRead: isRead ?? self.isRead,
            inReadingList: inReadingList ?? self.inReadingList,
            isBookmarked: isBookmarked ?? self.isBookmarked,
        )
    }
}

struct SavedArticleResult: Codable, Hashable {
    let articleId: Int
    let title: String
    let url: String
    let created: Bool
}

struct SubscriptionContext: Codable, Hashable {
    var subscriptionIds: [Int]
    var tagIds: [Int]
}

struct ArticleListItem: Codable, Identifiable, Hashable {
    let id: Int
    var title: String
    var sourceLanguage: String?
    var canonicalUrl: String?
    var previewText: String?
    var publishedAt: String?
    var fetchedAt: String
    var feed: FeedSummary
    var subscriptionContext: SubscriptionContext
    var userState: ArticleUserState
}

struct ReadingSessionArticle: Codable, Hashable {
    struct Feed: Codable, Hashable {
        let id: Int
        let title: String
    }
    let id: Int
    let title: String
    let sourceLanguage: String?
    let canonicalUrl: String?
    let publishedAt: String?
    let feed: Feed
}

extension ReadingSessionArticle {
    init(_ article: ArticleListItem) {
        self.init(
            id: article.id,
            title: article.title,
            sourceLanguage: article.sourceLanguage,
            canonicalUrl: article.canonicalUrl,
            publishedAt: article.publishedAt,
            feed: .init(id: article.feed.id, title: article.feed.title),
        )
    }
}

struct ReadingSessionItem: Codable, Identifiable, Hashable {
    var id: Int { articleId }
    let articleId: Int
    let sortOrder: Int
    let article: ReadingSessionArticle
    let createdAt: String?
    let isRead: Bool
}

struct ArticleContent: Codable, Hashable {
    let status: String
    let sourceLanguage: String?
    let text: String?
    let html: String?
    let errorMessage: String?
}

struct UserSettings: Codable, Hashable {
    var theme: String
    var language: String
    var readableLanguages: [String]
    var articleSortOrder: String
    var openInBrowserByDefault: Bool
    var markReadOnOpen: Bool
    var createdAt: String
    var updatedAt: String
}

struct OpmlImportJob: Codable, Hashable {
    struct Failure: Codable, Hashable {
        var feedUrl: String
        var reason: String
    }

    var jobId: String
    var status: String
    var queuedAt: String
    var finishedAt: String?
    var total: Int?
    var created: Int?
    var skipped: Int?
    var failed: Int?
    var failures: [Failure]?
}

struct ApiToken: Codable, Hashable, Identifiable {
    var id: Int
    var name: String
    var createdAt: String
}

// The token itself is only in the response that creates it.
struct CreatedApiToken: Codable, Hashable {
    struct SetupExample: Codable, Hashable {
        var name: String
        var location: String?
        var snippet: String
    }

    var id: Int
    var name: String
    var createdAt: String
    var token: String
    var endpoint: String
    var setupExamples: [SetupExample]
}

struct Account: Decodable {
    let email: String
}

struct DeletionAccepted: Codable, Hashable {
    var status: String
    var deletionToken: String
    var queuedAt: String
}

struct DeletionStatus: Codable, Hashable {
    var status: String
    var retryable: Bool?
    var errorCode: String?
}

struct StatusSubscription: Codable, Identifiable, Hashable {
    var subscriptionId: Int
    var feedTitle: String
    var feedId: Int
    var feedStatus: String
    var lastResult: String?
    var lastError: String?
    var lastFetchedAt: String?
    var consecutiveFailures: Int
    var fetchJob: FeedJob?

    var id: Int { subscriptionId }
}

struct FeedJob: Codable, Hashable {
    var status: String
    var requestedAt: String?
    var startedAt: String?
    var finishedAt: String?
    var lastError: String?
    var updatedAt: String?
    var stalled: Bool

    // A stalled job (pending/running but untouched past the stall window) is
    // not treated as active, so its row buttons stay enabled for a re-run.
    var isActive: Bool { (status == "pending" || status == "running") && !stalled }
}

struct StatusFeedsOverview: Codable, Hashable {
    var total: Int
    var active: Int
    var paused: Int
    var lastFetchedAt: String?
}

struct StatusOverview: Codable, Hashable {
    var generatedAt: String
    var feeds: StatusFeedsOverview
    var articles: StatusArticles
    var subscriptionStatuses: [StatusSubscription]

    struct StatusArticles: Codable, Hashable {
        var total: Int
    }
}

struct RefreshResult: Codable, Hashable {
    var accepted: Bool
    var enqueued: Int
    var enqueuedFeedIds: [Int]?
    var skipped: Int?
    var queuedAt: String
    // Of the feeds this refresh asked for, how many ended in a failed job.
    // Known only after waiting for completion; not part of the response.
    var failed = 0

    private enum CodingKeys: String, CodingKey {
        case accepted, enqueued, enqueuedFeedIds, skipped, queuedAt
    }

    // The sentence that closes a refresh.
    var notice: String {
        if failed > 0 { return L10n.format("%ld件のフィードを取得できませんでした。処理ステータスで確認できます。", failed) }
        if enqueued > 0 { return L10n.format("%ld件のフィードを更新しました。", enqueued) }
        if (skipped ?? 0) > 0 { return L10n.string("最近取得済みのため、今回の取得対象はありませんでした。") }
        return L10n.string("取得対象のフィードがありません。")
    }
}

struct ArticleListFilters: Hashable {
    var subscriptionId: Int?
    var tagId: Int?
    var read: Bool?
    var readingList: Bool? = nil
    var bookmarked: Bool?
    // "published_at_desc" | "fetched_at_desc"
    var sort: String?
    // "unread_first" | "read_first" | "none"
    var readOrder: String? = nil
}

enum DateFormatting {
    private static let isoWithFraction: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
    private static let iso: ISO8601DateFormatter = ISO8601DateFormatter()

    static func parse(_ value: String?) -> Date? {
        guard let value else { return nil }
        return isoWithFraction.date(from: value) ?? iso.date(from: value)
    }

    static func relative(_ value: String?) -> String {
        guard let date = parse(value) else { return "" }
        let formatter = RelativeDateTimeFormatter()
        let language = UserDefaults.standard.string(forKey: "filo:language") ?? "ja"
        formatter.locale = Locale(identifier: language == "zh" ? "zh-Hans" : language)
        formatter.unitsStyle = .short
        return formatter.localizedString(for: date, relativeTo: Date())
    }

    // web formatTime: relative within a week, then a dated label.
    static func time(_ value: String?) -> String {
        guard let date = parse(value) else { return "" }
        let language = UserDefaults.standard.string(forKey: "filo:language") ?? "ja"
        let labels: (now: String, m: String, h: String, d: String) = switch language {
        case "en": ("just now", " min ago", " hr ago", " days ago")
        case "zh": ("刚刚", "分钟前", "小时前", "天前")
        case "ko": ("방금", "분 전", "시간 전", "일 전")
        case "es": ("ahora", " min", " h", " días")
        default: ("たった今", "分前", "時間前", "日前")
        }
        let minutes = Int(Date().timeIntervalSince(date) / 60)
        if minutes < 1 { return labels.now }
        if minutes < 60 { return "\(minutes)\(labels.m)" }
        let hours = minutes / 60
        if hours < 24 { return "\(hours)\(labels.h)" }
        let days = hours / 24
        if days < 7 { return "\(days)\(labels.d)" }
        return date.formatted(
            .dateTime.year().month(.abbreviated).day()
                .locale(Locale(identifier: language == "zh" ? "zh-Hans" : language))
        )
    }

    static func date(_ value: String?) -> String {
        guard let date = parse(value) else { return "" }
        let language = UserDefaults.standard.string(forKey: "filo:language") ?? "ja"
        return date.formatted(
            .dateTime.year().month(.abbreviated).day()
                .locale(Locale(identifier: language == "zh" ? "zh-Hans" : language))
        )
    }

    static func compact(_ value: String?) -> String {
        guard let date = parse(value) else { return "" }
        let minutes = Int(Date().timeIntervalSince(date) / 60)
        if minutes < 1 { return L10n.string("今") }
        if minutes < 60 { return "\(minutes)\(L10n.string("分"))" }
        let hours = minutes / 60
        if hours < 24 { return "\(hours)\(L10n.string("時間"))" }
        let days = hours / 24
        if days < 7 { return "\(days)\(L10n.string("日"))" }
        let formatter = DateFormatter()
        let language = UserDefaults.standard.string(forKey: "filo:language") ?? "ja"
        formatter.locale = Locale(identifier: language == "zh" ? "zh-Hans" : language)
        formatter.dateFormat = "M/d"
        return formatter.string(from: date)
    }
}

// Add the next page. Reading an article moves it behind the cursor of an
// unread-first list, so a later page can return a row that is already shown.
func appendingArticlePage(_ page: [ArticleListItem], to current: [ArticleListItem]) -> [ArticleListItem] {
    let ids = Set(current.map(\.id))
    return current + page.filter { !ids.contains($0.id) }
}

// Roll back only the failed bulk read change, preserving other row edits.
func restoringArticleReadStates(_ current: [ArticleListItem], from previous: [ArticleListItem], restoreHidden: Bool = true) -> [ArticleListItem] {
    let states = Dictionary(uniqueKeysWithValues: previous.map { ($0.id, $0.userState.isRead) })
    var restored = current.map { article in
        var article = article
        if let isRead = states[article.id] { article.userState.isRead = isRead }
        return article
    }
    guard restoreHidden else { return restored }
    var ids = Set(restored.map(\.id))
    for (index, article) in previous.enumerated() where ids.insert(article.id).inserted {
        restored.insert(article, at: min(index, restored.count))
    }
    return restored
}
