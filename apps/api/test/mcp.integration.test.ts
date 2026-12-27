import { beforeEach, describe, expect, it } from "vitest";
import type { Env, JobMessage } from "../src/env";
import worker from "../src/index";
import { addArticles, createClient, createFeed, createUser, type TestUser } from "./support/app";
import { createTestD1, type TestD1 } from "./support/d1";

let t: TestD1;
let user: TestUser;
let feedId: number;
let subscriptionId: number;
let articleIds: number[];
let jobs: JobMessage[];
let allowed: boolean;

beforeEach(() => {
  t = createTestD1();
  jobs = [];
  allowed = true;
  user = createUser(t, "mcp");
  feedId = createFeed(t, "https://example.com/feed.xml");
  const [row] = t.rows<{ id: number }>(
    "INSERT INTO subscriptions (user_id, feed_id, initial_fetch_status, sort_order) VALUES (?, ?, 'ready', 0) RETURNING id",
    user.id,
    feedId,
  );
  subscriptionId = row!.id;
  t.exec("INSERT INTO subscription_unread_counts (subscription_id, user_id, feed_id, unread_count) VALUES (?, ?, ?, 0)", subscriptionId, user.id, feedId);
  articleIds = addArticles(t, feedId, [
    { publishedAt: "2026-09-01T00:00:00.000Z" },
    { publishedAt: "2026-09-02T00:00:00.000Z" },
    { publishedAt: "2026-09-03T00:00:00.000Z" },
  ]);
});

interface CreatedToken {
  id: number;
  name: string;
  token: string;
  endpoint: string;
  setupExamples: { name: string; location: string | null; snippet: string }[];
}

async function issueToken(owner = user, name = "Claude Code"): Promise<CreatedToken> {
  const { status, body } = await createClient(t, owner)<{ data: CreatedToken }>("POST", "/api-tokens", { name });
  expect(status).toBe(201);
  return body.data;
}

async function callMcp(authorization: string | undefined, method: string, params: unknown = {}, padding = ""): Promise<Response> {
  const env = {
    DB: t.db,
    JOBS: { send: async (message: JobMessage) => void jobs.push(message), sendBatch: async () => {} },
    CURSOR_SECRET: "test-cursor-secret",
    API_RATE_LIMITER: { limit: async () => ({ success: allowed }) },
  } as unknown as Env;
  return worker.fetch(new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) + padding,
  }) as never, env, { waitUntil() {}, passThroughOnException() {} } as never);
}

async function rpc<T>(token: string, method: string, params: unknown = {}): Promise<T> {
  const response = await callMcp(`Bearer ${token}`, method, params);
  expect(response.status).toBe(200);
  const text = await response.text();
  const data = text.startsWith("{") ? text : text.split("\n").find((line) => line.startsWith("data: {"))!.slice(6);
  return (JSON.parse(data) as { result: T }).result;
}

interface ToolResult { isError?: boolean; content: { text: string }[] }

async function callTool<T = Record<string, unknown>>(token: string, name: string, args: unknown = {}): Promise<T> {
  const result = await rpc<ToolResult>(token, "tools/call", { name, arguments: args });
  expect(result.isError, result.content[0]?.text).toBeFalsy();
  return JSON.parse(result.content[0]!.text) as T;
}

async function toolError(token: string, name: string, args: unknown): Promise<string> {
  const result = await rpc<ToolResult>(token, "tools/call", { name, arguments: args });
  expect(result.isError).toBe(true);
  return result.content[0]!.text;
}

describe("API tokens", () => {
  it("shows a token once and stores only its hash", async () => {
    const created = await issueToken(user, "  Claude Code  ");
    expect(created.name).toBe("Claude Code");
    expect(created.token).toMatch(/^filo_[A-Za-z0-9_-]{32}$/);
    expect(created.endpoint).toBe("http://localhost/mcp");
    expect(created.setupExamples.length).toBeGreaterThan(0);
    for (const { snippet } of created.setupExamples) {
      expect(snippet).toContain(created.endpoint);
      expect(snippet).toContain(`Bearer ${created.token}`);
    }

    const { body } = await createClient(t, user)<{ data: unknown[] }>("GET", "/api-tokens");
    expect(body.data).toEqual([{ id: created.id, name: "Claude Code", createdAt: expect.any(String) }]);
    expect(JSON.stringify(t.rows("SELECT * FROM api_tokens"))).not.toContain(created.token);
  });

  it("rejects a name that is too long or not a string", async () => {
    const client = createClient(t, user);
    expect((await client("POST", "/api-tokens", { name: "a".repeat(51) })).status).toBe(400);
    expect((await client("POST", "/api-tokens", { name: 1 })).status).toBe(400);
    expect((await client("POST", "/api-tokens", {})).status).toBe(201);
  });

  it("belongs to one user", async () => {
    const { id, token } = await issueToken();
    const other = createClient(t, createUser(t, "other"));
    expect((await other<{ data: unknown[] }>("GET", "/api-tokens")).body.data).toEqual([]);
    expect((await other("DELETE", `/api-tokens/${id}`)).status).toBe(404);
    expect((await callMcp(`Bearer ${token}`, "tools/list")).status).toBe(200);
  });

  it("stops working once it is deleted or the account is being deleted", async () => {
    const first = await issueToken();
    const second = await issueToken();
    expect((await createClient(t, user)("DELETE", `/api-tokens/${first.id}`)).status).toBe(200);
    expect((await callMcp(`Bearer ${first.token}`, "tools/list")).status).toBe(401);
    expect((await callMcp(`Bearer ${second.token}`, "tools/list")).status).toBe(200);

    t.exec("INSERT INTO deleted_user_tombstones (auth_user_id) VALUES ('auth-mcp')");
    expect((await callMcp(`Bearer ${second.token}`, "tools/list")).status).toBe(401);
    t.exec("DELETE FROM users WHERE id = ?", user.id);
    expect(t.rows("SELECT id FROM api_tokens")).toEqual([]);
  });
});

describe("/mcp", () => {
  it("rejects a request without a valid token", async () => {
    for (const authorization of [undefined, "Bearer ", "Bearer some-session-token", `Bearer filo_${"a".repeat(32)}`]) {
      const response = await callMcp(authorization, "tools/list");
      expect(response.status).toBe(401);
      expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
    }
  });

  it("limits requests and their size", async () => {
    const { token } = await issueToken();
    expect((await callMcp(`Bearer ${token}`, "tools/list", {}, " ".repeat(1024 * 1024))).status).toBe(413);
    allowed = false;
    expect((await callMcp(`Bearer ${token}`, "tools/list")).status).toBe(429);
  });

  it("lists the tools", async () => {
    const { token } = await issueToken();
    const { tools } = await rpc<{ tools: { name: string }[] }>(token, "tools/list");
    expect(tools.map((tool) => tool.name)).toEqual([
      "list_subscriptions", "list_articles", "get_article_content", "update_article", "mark_all_read", "save_article", "add_subscription",
    ]);
  });

  it("lists subscriptions and pages through articles", async () => {
    const { token } = await issueToken();
    expect(await callTool(token, "list_subscriptions")).toMatchObject({
      unreadCounts: { allArticles: 3, readingList: 0 },
      subscriptions: [{ id: subscriptionId, title: "https://example.com/feed.xml", unreadCount: 3 }],
    });

    type Page = { articles: { id: number }[]; nextCursor: string | null; latestArticleId?: number };
    const first = await callTool<Page>(token, "list_articles", { subscriptionId, read: false, limit: 2 });
    expect(first.articles.map(({ id }) => id)).toEqual([articleIds[2], articleIds[1]]);
    expect(first.latestArticleId).toBe(articleIds[2]);
    const second = await callTool<Page>(token, "list_articles", { subscriptionId, read: false, limit: 2, cursor: first.nextCursor });
    expect(second.articles.map(({ id }) => id)).toEqual([articleIds[0]]);
    expect(second.nextCursor).toBeNull();
  });

  it("updates an article and lists the collections", async () => {
    const { token } = await issueToken();
    const articleId = articleIds[0]!;
    expect(await callTool(token, "update_article", { articleId, isRead: true, inReadingList: true, isBookmarked: true }))
      .toMatchObject({ articleId, isRead: true, inReadingList: true, isBookmarked: true });
    expect(await callTool(token, "list_articles", { collection: "bookmarks" })).toMatchObject({ articles: [{ id: articleId }] });
    expect(await callTool(token, "update_article", { articleId, inReadingList: false })).toMatchObject({ isRead: true, inReadingList: false, isBookmarked: true });
    expect(await callTool(token, "list_articles", { collection: "reading_list" })).toMatchObject({ articles: [] });
    expect(await toolError(token, "update_article", { articleId })).toContain("at least one");
  });

  it("moves an article outside the subscriptions between the collections", async () => {
    const { token } = await issueToken();
    const articleId = articleIds[0]!;
    await callTool(token, "update_article", { articleId, inReadingList: true });
    t.exec("DELETE FROM subscriptions WHERE id = ?", subscriptionId);
    expect(await callTool(token, "update_article", { articleId, inReadingList: false, isBookmarked: true }))
      .toMatchObject({ inReadingList: false, isBookmarked: true });
  });

  it("marks articles read only up to the given one", async () => {
    const { token } = await issueToken();
    expect(await callTool(token, "mark_all_read", { subscriptionId, upToArticleId: articleIds[1] })).toEqual({ subscriptionId, unreadCount: 1 });
    await callTool(token, "mark_all_read", { upToArticleId: articleIds[2] });
    expect(await callTool(token, "list_subscriptions")).toMatchObject({ unreadCounts: { allArticles: 0 } });
    expect(await toolError(token, "mark_all_read", {})).toContain("upToArticleId");
    expect(await toolError(token, "mark_all_read", { upToArticleId: 1, subscriptionId: 1, tagId: 1 })).toContain("not both");
  });

  it("extracts the content of an article on request", async () => {
    const { token } = await issueToken();
    const articleId = articleIds[0]!;
    expect(await callTool(token, "get_article_content", { articleId })).toEqual({ articleId, status: "pending" });
    expect(await callTool(token, "get_article_content", { articleId })).toEqual({ articleId, status: "pending" });
    expect(jobs).toEqual([{ jobType: "extract_content", articleId }]);
    t.exec("UPDATE article_contents SET status = 'ready', text = ? WHERE article_id = ?", "a".repeat(100_001), articleId);
    const content = await callTool<{ text: string; truncated: boolean }>(token, "get_article_content", { articleId });
    expect(content.text).toHaveLength(100_000);
    expect(content.truncated).toBe(true);
  });

  it("does not reach another user's articles", async () => {
    const { token } = await issueToken(createUser(t, "other"));
    expect(await callTool(token, "list_articles")).toMatchObject({ articles: [] });
    expect(await toolError(token, "get_article_content", { articleId: articleIds[0] })).toBeTruthy();
    expect(await toolError(token, "update_article", { articleId: articleIds[0], isRead: true })).toBeTruthy();
    expect(await toolError(token, "mark_all_read", { subscriptionId, upToArticleId: articleIds[2] })).toBeTruthy();
  });

  it("saves a page to the reading list", async () => {
    const { token } = await issueToken();
    await callTool(token, "save_article", { url: "https://example.org/story", title: "Story" });
    expect(await callTool(token, "list_articles", { collection: "reading_list" })).toMatchObject({ articles: [{ title: "Story", url: "https://example.org/story" }] });
    expect(await toolError(token, "save_article", { url: "ftp://example.org/story" })).toBeTruthy();
  });
});
