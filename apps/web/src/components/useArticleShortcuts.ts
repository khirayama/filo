import { useCallback, useEffect, useRef, useState } from "react";
import type { ArticleListItem } from "../api/types";
import { articleShortcut, isShortcutIgnoredFor, shortcutsEnabled } from "../lib/articleShortcuts";
import { focusPageTitle, isFocusLost } from "../lib/focus";
import { openExternalUrl } from "../lib/url";

type ArticlePatch = { isRead: boolean } | { inReadingList: boolean } | { isBookmarked: boolean };

function articleRow(articleId: number | undefined): HTMLElement | null {
  return articleId === undefined ? null : document.getElementById(`filo-article-${articleId}`);
}

function isRowVisible(articleId: number | undefined): boolean {
  const row = articleRow(articleId);
  if (!row) return false;
  const headerBottom = document.querySelector<HTMLElement>("[data-filo-page-header]")?.getBoundingClientRect().bottom ?? 0;
  const rect = row.getBoundingClientRect();
  return rect.bottom > headerBottom && rect.top < window.innerHeight;
}

function focusRow(articleId: number | undefined): void {
  articleRow(articleId)?.querySelector<HTMLElement>(".fl-article-title")?.focus({ preventScroll: true });
}

// The article list keyboard (SPEC/SHORTCUTS.md), shared by every list screen.
// The selected row holds the focus, so a screen reader follows J / K and Tab
// goes on to the row's own controls.
export function useArticleShortcuts({
  articles,
  onUpdateState,
  onOpen,
  onRefresh,
  onMarkAll,
}: {
  articles: ArticleListItem[];
  onUpdateState: (articleId: number, patch: ArticlePatch) => void;
  onOpen: (articleId: number) => void;
  onRefresh?: () => void;
  // Absent where the list has no bulk action (reading list, bookmarks).
  onMarkAll?: () => void;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  // The row that held the focus last, until the focus goes somewhere else.
  const focusedArticleId = useRef<number | null>(null);

  useEffect(() => {
    const select = (index: number) => {
      const articleId = articles[index]?.id;
      setActiveIndex(index);
      focusRow(articleId);
      articleRow(articleId)?.scrollIntoView({ block: "center" });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      // A modal dialog owns the keyboard until it closes.
      if (event.defaultPrevented || !shortcutsEnabled() || document.querySelector("[role='dialog'][aria-modal='true']")) return;
      if (isShortcutIgnoredFor(event.target as Element | null, event.key)) return;
      const action = articleShortcut(event);
      if (!action) return;
      event.preventDefault();
      if (action === "next" || action === "previous") {
        if (articles.length === 0) return;
        if (activeIndex != null && isRowVisible(articles[activeIndex]?.id)) {
          select(Math.max(0, Math.min(articles.length - 1, activeIndex + (action === "next" ? 1 : -1))));
        } else {
          select(Math.max(0, articles.findIndex((article) => isRowVisible(article.id))));
        }
      } else if (action === "refresh") {
        onRefresh?.();
      } else if (action === "markAll") {
        onMarkAll?.();
      } else {
        const index = activeIndex ?? 0;
        const article = articles[index];
        if (!article) return;
        select(index);
        if (action === "open" || action === "external") {
          onOpen(article.id);
          openExternalUrl(article.canonicalUrl);
        } else {
          onUpdateState(article.id, action === "read"
            ? { isRead: !article.userState.isRead }
            : action === "list"
              ? { inReadingList: !article.userState.inReadingList }
              : { isBookmarked: !article.userState.isBookmarked });
        }
      }
    };
    // Tab moves the selection too, so the keys act on the row in focus.
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as Element;
      const rowId = target.closest(".fl-article-row")?.id;
      const index = rowId === undefined ? -1 : articles.findIndex((article) => `filo-article-${article.id}` === rowId);
      focusedArticleId.current = articles[index]?.id ?? null;
      if (index >= 0 && target.matches(":focus-visible")) setActiveIndex(index);
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
    };
  });

  useEffect(() => {
    setActiveIndex((index) => index == null || articles.length === 0 ? null : Math.min(index, articles.length - 1));
    // The row in focus left the list (marked read under "unread", say): the
    // one that took its place gets the focus.
    if (focusedArticleId.current === null || articles.some(({ id }) => id === focusedArticleId.current)) return;
    if (!isFocusLost()) return;
    if (activeIndex != null && articles.length > 0) focusRow(articles[Math.min(activeIndex, articles.length - 1)]?.id);
    if (isFocusLost()) focusPageTitle();
  }, [articles]);

  const activeArticleId = activeIndex == null ? undefined : articles[activeIndex]?.id;
  const clearSelection = useCallback(() => setActiveIndex(null), []);
  return { activeArticleId, clearSelection };
}
