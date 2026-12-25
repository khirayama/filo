import type { ArticleListItem, ArticleListFilters, ArticleUserState } from "../api/types";

// Whether a row still matches the visible list after a state change.
// `keepInList` pins a row that was opened so the list does not move under the
// reader, even though the unread filter would now hide it.
export function articleRemainsInList(
  state: ArticleUserState,
  filters: Pick<ArticleListFilters, "read" | "readingList" | "bookmarked">,
  keepInList = false,
): boolean {
  return keepInList
    || (filters.bookmarked === undefined || state.isBookmarked === filters.bookmarked)
      && (filters.readingList === undefined || state.inReadingList === filters.readingList)
      && (filters.read === undefined || state.isRead === filters.read);
}

// Add the next page. Reading an article moves it behind the cursor of an
// unread-first list, so a later page can return a row that is already shown.
export function appendArticlePage(current: ArticleListItem[], page: ArticleListItem[]): ArticleListItem[] {
  const ids = new Set(current.map((article) => article.id));
  return [...current, ...page.filter((article) => !ids.has(article.id))];
}

// Restore read flags and hidden rows without reverting other row edits.
export function restoreArticleReadStates(current: ArticleListItem[], previous: ArticleListItem[], restoreHidden = true): ArticleListItem[] {
  const states = new Map(previous.map((article) => [article.id, article.userState.isRead]));
  const restored = current.map((article) => states.has(article.id)
    ? { ...article, userState: { ...article.userState, isRead: states.get(article.id)! } }
    : article);
  if (!restoreHidden) return restored;
  const ids = new Set(restored.map((article) => article.id));
  previous.forEach((article, index) => {
    if (!ids.has(article.id)) {
      restored.splice(Math.min(index, restored.length), 0, article);
      ids.add(article.id);
    }
  });
  return restored;
}
