import { API_BASE_URL } from "./config";
import { clearToken, fetchOrFail, getToken } from "./auth";
import { errorMessageForCode, type SupportedLanguage } from "../../web/src/lib/messages";
import type { Theme } from "../../web/src/lib/theme";
import type { ReaderItem } from "./reader";
import { safeHttpUrl } from "./url";

interface ReadingArticle {
  id: number;
  title: string;
  canonicalUrl: string | null;
  feed: { title: string };
  userState: { isRead: boolean };
}

interface ArticleContent {
  status: "not_requested" | "pending" | "ready" | "error";
  sourceLanguage?: string | null;
  text?: string | null;
}

export class ExtensionApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = await getToken();
  if (!token) throw new ExtensionApiError(401, "サインインが必要です。");
  const response = await fetchOrFail(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => null) as
    | { data?: T; meta?: { nextCursor?: string | null }; error?: { code?: string } }
    | null;
  if (response.status === 401) {
    await clearToken();
    throw new ExtensionApiError(401, "サインインが必要です。");
  }
  if (!response.ok) throw new ExtensionApiError(response.status, errorMessageForCode(json?.error?.code));
  return json as T;
}

function toReaderItem(article: ReadingArticle): ReaderItem | null {
  const url = safeHttpUrl(article.canonicalUrl);
  if (!url) return null;
  return {
    articleId: article.id,
    title: article.title,
    url,
    feedTitle: article.feed.title,
    isRead: article.userState.isRead,
  };
}

export interface AccountSettings {
  language: SupportedLanguage;
  theme: Theme;
}

export const api = {
  async getSettings(): Promise<AccountSettings> {
    return (await request<{ data: AccountSettings }>("GET", "/api/v1/settings")).data;
  },
  // The reading list in its canonical order (the same query the apps use).
  async listReadingList(): Promise<ReaderItem[]> {
    const items: ReaderItem[] = [];
    let cursor: string | null = null;
    do {
      const params = new URLSearchParams({ readingList: "true", limit: "100" });
      if (cursor) params.set("cursor", cursor);
      const page = await request<{ data: ReadingArticle[]; meta?: { nextCursor?: string | null } }>("GET", `/api/v1/articles?${params}`);
      for (const article of page.data) {
        const item = toReaderItem(article);
        if (item) items.push(item);
      }
      cursor = page.meta?.nextCursor ?? null;
    } while (cursor);
    return items;
  },
  async importArticle(input: { url: string; title?: string }): Promise<{ articleId: number; title: string; url: string }> {
    return (await request<{ data: { articleId: number; title: string; url: string } }>("POST", "/api/v1/articles/import", input)).data;
  },
  async removeFromReadingList(articleId: number): Promise<void> {
    await request("DELETE", `/api/v1/articles/${articleId}/reading-list`);
  },
  async markRead(articleId: number): Promise<void> {
    await request("PATCH", `/api/v1/articles/${articleId}/state`, { isRead: true });
  },
  // Server-side extraction, used when the page itself yields no readable text.
  async fetchArticleText(articleId: number): Promise<{ text: string; lang: string | null } | null> {
    await request("POST", `/api/v1/articles/${articleId}/content`, {});
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const content = (await request<{ data: ArticleContent }>("GET", `/api/v1/articles/${articleId}/content`)).data;
      if (content.status === "ready" && content.text) return { text: content.text, lang: content.sourceLanguage ?? null };
      if (content.status === "error") return null;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return null;
  },
};
