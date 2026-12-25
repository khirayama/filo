import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { ApiClient } from "../api/client";
import type { ArticleListFilters, ArticleListItem, ArticleUserState } from "../api/types";
import { errorMessage } from "../lib/messages";
import { appendArticlePage, articleRemainsInList, restoreArticleReadStates } from "../lib/articleReadState";
import { articleItem, trackEvent } from "../lib/analytics";
import { useIsDesktop } from "./AppShell";
import { useAppData } from "./AppDataContext";
import { useTitleTranslation } from "./TitleTranslationContext";
import { openExternalUrl, safeHttpUrl } from "../lib/url";
import { ErrorBox, Icon, IconButton, Spinner, formatTimeCompact, palette } from "./ui";

type ArticleStateMutation =
  | { isRead: boolean }
  | { inReadingList: boolean }
  | { isBookmarked: boolean };

export function useArticleList(api: ApiClient, filters: ArticleListFilters) {
  const { language, settings, adjustUnreadCounts } = useAppData();
  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const filtersKey = JSON.stringify(filters);
  const generation = useRef(0);
  const pendingArticles = useRef(new Set<number>());
  const [hasNewArticles, setHasNewArticles] = useState(false);
  const watermark = useRef<{ api: ApiClient; filtersKey: string; id: number } | null>(null);
  // "Mark all as read" covers what this list has loaded, never what arrived after.
  const [markAllUpToId, setMarkAllUpToId] = useState<number | null>(null);
  const viewIdentity = useRef({ api, filtersKey });
  viewIdentity.current = { api, filtersKey };

  const load = useCallback(async () => {
    const gen = ++generation.current;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    setLoadMoreError(null);
    try {
      const parsed = JSON.parse(filtersKey) as ArticleListFilters;
      const result = await api.listArticles(parsed);
      if (generation.current !== gen) return false;
      watermark.current = result.latestArticleId === undefined ? null : { api, filtersKey, id: result.latestArticleId };
      setMarkAllUpToId(result.latestArticleId ?? null);
      setHasNewArticles(false);
      setArticles(result.articles);
      setNextCursor(result.nextCursor);
      return true;
    } catch (e) {
      if (generation.current !== gen) return false;
      setError(errorMessage(e, language));
      return false;
    } finally {
      if (generation.current === gen) setLoading(false);
    }
  }, [api, filtersKey, language]);

  useEffect(() => {
    watermark.current = null;
    setMarkAllUpToId(null);
    setHasNewArticles(false);
    // Another view's rows must not linger under the new title. Reloads of the
    // same view keep their rows on screen until the new page arrives.
    setArticles([]);
    setNextCursor(null);
    void load();
    return () => { generation.current += 1; };
  }, [load]);

  useEffect(() => {
    let disposed = false;
    let checking = false;
    const check = async () => {
      const baseline = watermark.current;
      if (document.visibilityState !== "visible" || checking || !baseline
        || baseline.api !== api || baseline.filtersKey !== filtersKey) return;
      const gen = generation.current;
      checking = true;
      try {
        const result = await api.listArticles({ ...JSON.parse(filtersKey) as ArticleListFilters, checkNew: true, afterId: baseline.id });
        if (!disposed && document.visibilityState === "visible" && generation.current === gen && watermark.current === baseline) {
          setHasNewArticles((result.latestArticleId ?? 0) > baseline.id);
        }
      } catch {
        // Background checks should not interrupt reading on a network failure.
      } finally {
        checking = false;
      }
    };
    const onVisible = () => { void check(); };
    const timer = window.setInterval(onVisible, 30_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [api, filtersKey]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    const gen = generation.current;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const parsed = JSON.parse(filtersKey) as ArticleListFilters;
      const result = await api.listArticles({ ...parsed, cursor: nextCursor });
      if (generation.current !== gen) return;
      setArticles((prev) => appendArticlePage(prev, result.articles));
      setNextCursor(result.nextCursor);
    } catch (e) {
      if (generation.current !== gen) return;
      setLoadMoreError(errorMessage(e, language));
    } finally {
      if (generation.current === gen) setLoadingMore(false);
    }
  }, [api, filtersKey, language, nextCursor, loadingMore]);

  // Apply the change before the request so the row answers the tap at once;
  // the response then confirms it, and a failure puts the old state back.
  // `keepInList` leaves the row where it is even when the filter would now
  // hide it, so opening an article under "unread" does not shift the list.
  const updateState = useCallback(
    async (articleId: number, patch: ArticleStateMutation, { keepInList = false }: { keepInList?: boolean } = {}) => {
      if (pendingArticles.current.has(articleId)) return;
      const article = articles.find((candidate) => candidate.id === articleId);
      if (!article) return;
      pendingArticles.current.add(articleId);
      setError(null);
      const originalIndex = articles.findIndex((candidate) => candidate.id === articleId);
      const isSubscribed = article.subscriptionContext.subscriptionIds.length > 0;
      const adjustCounts = (from: ArticleUserState, to: ArticleUserState) => {
        adjustUnreadCounts({
          allArticles: isSubscribed ? Number(!to.isRead) - Number(!from.isRead) : 0,
          readingList: Number(!to.isRead && to.inReadingList) - Number(!from.isRead && from.inReadingList),
          subscriptionIds: article.subscriptionContext.subscriptionIds,
        });
      };
      // Same-filter reloads may race with this write and read the old server
      // state, so still apply the mutation response after those reloads.
      // Only discard it when the API/user or visible filters have changed.
      const isCurrentView = () => viewIdentity.current.api === api && viewIdentity.current.filtersKey === filtersKey;
      const applyState = (state: ArticleUserState) => {
        if (!isCurrentView()) return;
        const currentFilters = JSON.parse(filtersKey) as ArticleListFilters;
        setArticles((prev) =>
          prev.flatMap((a) => {
            if (a.id !== articleId) return [a];
            return articleRemainsInList(state, currentFilters, keepInList)
              ? [{ ...a, userState: state }]
              : [];
          }),
        );
      };

      const before = article.userState;
      const optimistic = { ...before, ...patch };
      applyState(optimistic);
      adjustCounts(before, optimistic);
      try {
        const state = "isRead" in patch
          ? await api.setArticleRead(articleId, patch.isRead)
          : "inReadingList" in patch
            ? await api.setReadingListMembership(articleId, patch.inReadingList)
            : await api.setBookmarkMembership(articleId, patch.isBookmarked);
        if ("isRead" in patch) {
          trackEvent(patch.isRead ? "mark_article_read" : "mark_article_unread", { article_id: String(article.id) });
        } else if ("inReadingList" in patch) {
          trackEvent(patch.inReadingList ? "add_to_reading_list" : "remove_from_reading_list", { article_id: String(article.id) });
        } else {
          trackEvent(patch.isBookmarked ? "add_to_wishlist" : "remove_from_wishlist", { items: [articleItem(article)] });
        }
        applyState(state);
        adjustCounts(optimistic, state);
      } catch (e) {
        adjustCounts(optimistic, before);
        if (isCurrentView()) {
          setError(errorMessage(e, language));
          setArticles((prev) => {
            if (prev.some((a) => a.id === articleId)) {
              return prev.map((a) => (a.id === articleId ? { ...a, userState: before } : a));
            }
            const restored = [...prev];
            restored.splice(Math.min(originalIndex, restored.length), 0, article);
            return restored;
          });
        }
      } finally {
        pendingArticles.current.delete(articleId);
      }
    },
    [api, articles, filtersKey, language, adjustUnreadCounts],
  );

  // Opening an article from the list marks it read when the user wants that.
  const markOpened = useCallback((articleId: number) => {
    if (!settings?.markReadOnOpen) return;
    const article = articles.find((candidate) => candidate.id === articleId);
    if (!article || article.userState.isRead) return;
    void updateState(articleId, { isRead: true }, { keepInList: true });
  }, [articles, settings?.markReadOnOpen, updateState]);

  // "Mark all as read" shows its result at once; the caller reloads afterwards.
  const markAllReadLocally = useCallback(() => {
    const previous = articles;
    const isCurrentView = () => viewIdentity.current.api === api && viewIdentity.current.filtersKey === filtersKey;
    const hidesRead = (JSON.parse(filtersKey) as ArticleListFilters).read === false;
    setArticles((prev) =>
      hidesRead ? [] : prev.map((a) => (a.userState.isRead ? a : { ...a, userState: { ...a.userState, isRead: true } })),
    );
    return () => {
      if (isCurrentView()) setArticles((current) => restoreArticleReadStates(current, previous, hidesRead));
    };
  }, [api, articles, filtersKey]);

  return { articles, nextCursor, loading, loadingMore, error, loadMoreError, hasNewArticles, markAllUpToId, reload: load, loadMore, updateState, markOpened, markAllReadLocally };
}

export function ArticleRows({
  articles,
  loading,
  loadingMore,
  error,
  loadMoreError,
  nextCursor,
  onRetry,
  onLoadMore,
  onUpdateState,
  onOpen,
  activeArticleId,
  emptyContent,
  showFeed = true,
}: {
  articles: ArticleListItem[];
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  loadMoreError: string | null;
  nextCursor: string | null;
  onRetry: () => void;
  onLoadMore: () => void;
  onUpdateState?: (articleId: number, patch: ArticleStateMutation) => void;
  onOpen?: (articleId: number) => void;
  activeArticleId?: number;
  emptyContent: React.ReactNode;
  // Off inside a single subscription, where every row has the same feed.
  showFeed?: boolean;
}) {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const viewedArticleIds = useRef("");
  const { t } = useAppData();
  const { enabled: translationEnabled, request: requestTranslations } = useTitleTranslation();

  useEffect(() => {
    if (loading || articles.length === 0) return;
    const articleIds = articles.map((article) => article.id).join(",");
    if (viewedArticleIds.current === articleIds) return;
    viewedArticleIds.current = articleIds;
    trackEvent("view_item_list", {
      item_list_name: "articles",
      items: articles.slice(0, 100).map(articleItem),
    });
  }, [articles, loading]);

  // 翻訳トグルが ON の間は、表示された記事(スクロールで増えた分も含む)を翻訳対象にする
  useEffect(() => {
    if (!translationEnabled || articles.length === 0) return;
    requestTranslations(
      articles.map((article) => ({
        id: article.id,
        title: article.title,
        sourceLanguage: article.sourceLanguage,
      })),
    );
  }, [articles, translationEnabled, requestTranslations]);

  // Feedly-style infinite scroll: load the next page as the end of the list
  // nears. After a failure the reader decides when to try again.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !nextCursor || loadMoreError) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onLoadMore();
      },
      { rootMargin: "400px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [nextCursor, onLoadMore, loadMoreError]);

  if (loading && articles.length === 0) return <Spinner />;
  if (articles.length === 0 && !error) return <>{emptyContent}</>;
  return (
    <>
      {error ? <div style={{ padding: "16px var(--fl-page-gutter)" }}><ErrorBox message={error} onRetry={onRetry} /></div> : null}
      <ul aria-label={t("記事一覧")} className="fl-article-list">
        {articles.map((article) => (
          <ArticleRow key={article.id} article={article} onUpdateState={onUpdateState} onOpen={onOpen} active={article.id === activeArticleId} showFeed={showFeed} />
        ))}
      </ul>
      <div ref={sentinelRef} aria-hidden="true" />
      {loadingMore ? <Spinner /> : null}
      {loadMoreError ? <div style={{ padding: "16px var(--fl-page-gutter)" }}><ErrorBox message={loadMoreError} onRetry={onLoadMore} /></div> : null}
      {nextCursor && !loadingMore && !loadMoreError ? <div className="fl-article-more"><button type="button" className="fl-btn fl-btn--secondary" onClick={onLoadMore}>{t("もっと読み込む")}</button></div> : null}
    </>
  );
}

function ArticleRow({
  article,
  onUpdateState,
  onOpen,
  active = false,
  showFeed,
}: {
  article: ArticleListItem;
  onUpdateState?: (articleId: number, patch: ArticleStateMutation) => void;
  onOpen?: (articleId: number) => void;
  active?: boolean;
  showFeed: boolean;
}) {
  const isDesktop = useIsDesktop();
  const { t, language } = useAppData();
  const [showOriginal, setShowOriginal] = useState(false);
  const { isRead, inReadingList, isBookmarked } = article.userState;
  const { enabled: translationEnabled, titleFor } = useTitleTranslation();
  const translatedTitle = titleFor(article.id);
  const isTranslated = translatedTitle != null;
  const displayTitle = showOriginal || !isTranslated ? article.title : translatedTitle;
  const articleUrl = safeHttpUrl(article.canonicalUrl);
  const subscriptionId = article.subscriptionContext.subscriptionIds[0];
  const opened = () => {
    trackEvent("select_item", { items: [articleItem(article)] });
    onOpen?.(article.id);
  };
  const openRow = (event: React.MouseEvent<HTMLLIElement>) => {
    if (!articleUrl || (event.target as HTMLElement).closest("a, button, input, select, textarea")) return;
    opened();
    openExternalUrl(articleUrl);
  };

  const titleEl = articleUrl ? (
    <a
      href={articleUrl}
      target="_blank"
      rel="noreferrer"
      onClick={opened}
      // A middle click opens the link in a background tab, which is still opening it.
      onAuxClick={(event) => { if (event.button === 1) opened(); }}
      className="fl-article-title"
    >
      {displayTitle}
    </a>
  ) : (
    <span className="fl-article-title">{displayTitle}</span>
  );

  const feedContent = <span>{article.feed.title}</span>;
  const feedEl = subscriptionId != null ? (
    <Link to={`/subscriptions/${subscriptionId}`} className="fl-article-feed">{feedContent}</Link>
  ) : (
    <span className="fl-article-feed">{feedContent}</span>
  );

  // The label names what the title currently shows (a state, not an action).
  // Both labels are stacked in one grid cell so the toggle width never changes.
  const translationLabels = (
    <span className="fl-translation-labels">
      <span data-visible={!showOriginal}>{t("翻訳")}</span>
      <span data-visible={showOriginal}>{t("原文")}</span>
    </span>
  );

  const translationToggle = isTranslated ? (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setShowOriginal((v) => !v);
      }}
      className="fl-translation-toggle"
    >
      {translationLabels}
    </button>
  ) : null;

  // Desktop keeps a fixed-width slot before every title while translation is
  // on, so titles start at the same x whether or not the row has a toggle.
  const translationSlot = translationEnabled ? (
    translationToggle ?? (
      <span aria-hidden className="fl-translation-toggle fl-translation-toggle--placeholder">
        {translationLabels}
      </span>
    )
  ) : null;

  const articleDate = article.publishedAt ?? article.fetchedAt;
  const dateEl = (
    <time dateTime={articleDate ?? undefined} className="fl-article-date">
      {formatTimeCompact(articleDate, language)}
    </time>
  );

  // Saved states stay visible as small marks; the full toggle set appears on
  // hover (desktop) or is always present (touch).
  const marks = isDesktop && (inReadingList || isBookmarked) ? (
    <span className="fl-article-marks">
      {inReadingList ? <span title={t("リーディングリスト")} style={{ color: palette.accent }}><Icon name="playlist" size={14} /></span> : null}
      {isBookmarked ? <span title={t("ブックマーク")} style={{ color: palette.star }}><Icon name="bookmark" size={14} filled /></span> : null}
    </span>
  ) : null;

  const actions = onUpdateState ? (
    <div className="fl-article-actions">
      <IconButton
        icon="checkCircle"
        label={isRead ? t("未読にする") : t("既読にする")}
        color={isRead ? palette.accent : undefined}
        filled={false}
        onClick={() => onUpdateState(article.id, { isRead: !isRead })}
      />
      <IconButton
        icon="queueAdd"
        label={inReadingList ? t("リーディングリストから削除") : t("リーディングリストに追加")}
        active={inReadingList}
        color={inReadingList ? palette.accent : undefined}
        onClick={() => onUpdateState(article.id, { inReadingList: !inReadingList })}
      />
      <IconButton
        icon="bookmark"
        label={isBookmarked ? t("ブックマークを解除") : t("ブックマーク")}
        active={isBookmarked}
        color={isBookmarked ? palette.star : undefined}
        onClick={() => onUpdateState(article.id, { isBookmarked: !isBookmarked })}
      />
    </div>
  ) : null;

  if (isDesktop) {
    return (
      <li
        id={`filo-article-${article.id}`}
        className="fl-article-row fl-article-row--desktop"
        data-read={isRead}
        data-active={active}
        onClick={openRow}
      >
        {showFeed ? feedEl : null}
        <div className="fl-article-main">
          {translationSlot}
          {titleEl}
          {article.previewText ? <span className="fl-article-preview">{article.previewText}</span> : null}
        </div>
        <div className="fl-article-meta">
          {marks}
          {dateEl}
        </div>
        {actions}
      </li>
    );
  }

  return (
    <li
      id={`filo-article-${article.id}`}
      className="fl-article-row fl-article-row--mobile"
      data-read={isRead}
      data-active={active}
      onClick={openRow}
    >
      <div className="fl-article-head">
        {showFeed ? feedEl : null}
        {translationToggle}
        <span style={{ flex: 1 }} />
        {dateEl}
        {actions}
      </div>
      {titleEl}
    </li>
  );
}

export function NewArticlesNotice({ visible, disabled, onLoad }: { visible: boolean; disabled?: boolean; onLoad: () => void }) {
  const { t } = useAppData();
  if (!visible) return null;
  return (
    <div className="fl-new-articles" role="status" aria-live="polite">
      <button type="button" className="fl-btn fl-btn--primary" disabled={disabled} onClick={onLoad}>
        <Icon name="refresh" size={16} />
        {t("新着記事があります")}
      </button>
    </div>
  );
}
