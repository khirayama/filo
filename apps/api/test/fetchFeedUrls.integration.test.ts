import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { runFetchFeed } from "../src/jobs/fetchFeed";
import { createFeed } from "./support/app";
import { createTestD1, type TestD1 } from "./support/d1";

function rss(channelLink: string, items: string): string {
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title>${channelLink}${items}</channel></rss>`;
}

describe("URLs stored by a feed fetch", () => {
  let t: TestD1;
  let feedId: number;

  async function fetchWith(xml: string) {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(xml, { status: 200 })));
    await runFetchFeed({ DB: t.db } as unknown as Env, feedId, "refresh");
  }

  function siteUrl(): string | null {
    return t.rows<{ site_url: string | null }>("SELECT site_url FROM feeds WHERE id = ?", feedId)[0]!.site_url;
  }

  function articleUrls(): Array<string | null> {
    return t
      .rows<{ canonical_url: string | null }>("SELECT canonical_url FROM articles WHERE feed_id = ? ORDER BY guid", feedId)
      .map((row) => row.canonical_url);
  }

  beforeEach(() => {
    t = createTestD1();
    feedId = createFeed(t, "https://example.com/blog/feed.xml");
  });

  afterEach(() => vi.unstubAllGlobals());

  it("keeps the stored site URL when the feed has no usable link", async () => {
    t.exec("UPDATE feeds SET site_url = 'https://example.com/blog' WHERE id = ?", feedId);
    await fetchWith(rss("", ""));
    expect(siteUrl()).toBe("https://example.com/blog");

    await fetchWith(rss("<link>javascript:alert(1)</link>", ""));
    expect(siteUrl()).toBe("https://example.com/blog");
  });

  it("stores the site URL as published, resolved against the feed", async () => {
    await fetchWith(rss("<link>http://example.com/blog/?lang=ja</link>", ""));
    expect(siteUrl()).toBe("http://example.com/blog/?lang=ja");

    await fetchWith(rss("<link>/home/</link>", ""));
    expect(siteUrl()).toBe("https://example.com/home/");
  });

  it("resolves relative article links and drops non-web ones", async () => {
    await fetchWith(rss("<link>https://example.com</link>", `
      <item><title>A</title><link>posts/a</link><guid>a</guid></item>
      <item><title>B</title><link>javascript:alert(1)</link><guid>b</guid></item>`));
    expect(articleUrls()).toEqual(["https://example.com/blog/posts/a", null]);
  });

  it("gives the newest item of a feed the highest id", async () => {
    await fetchWith(rss("", "<item><guid>new</guid></item><item><guid>old</guid></item>"));
    expect(t.rows<{ guid: string }>("SELECT guid FROM articles ORDER BY id DESC").map((row) => row.guid))
      .toEqual(["new", "old"]);
  });

  it("recognizes an article without a guid by its normalized URL", async () => {
    const urls = () => t.rows("SELECT id, dedupe_key FROM articles");
    await fetchWith(rss("", "<item><title>A</title><link>http://example.com/a/?utm_source=rss</link></item>"));
    expect(urls()).toEqual([{ id: 1, dedupe_key: "url:https://example.com/a" }]);
    // Rows from before the normalization keep their id instead of coming back as new.
    t.exec("UPDATE articles SET dedupe_key = 'url:https://example.com/a/'");
    await fetchWith(rss("", "<item><title>A</title><link>https://example.com/a/</link></item>"));
    expect(urls()).toEqual([{ id: 1, dedupe_key: "url:https://example.com/a" }]);
  });

  it("dates an article from the future by its fetch time", async () => {
    const date = () => t.rows<{ published_at: string; fetched_at: string }>("SELECT published_at, fetched_at FROM articles")[0]!;
    const item = (pubDate: Date) => rss("", `<item><guid>a</guid><pubDate>${pubDate.toUTCString()}</pubDate></item>`);
    await fetchWith(item(new Date(Date.now() + 86_400_000)));
    const first = date();
    expect(first.published_at).toBe(first.fetched_at);
    // Still so on later fetches, before and after the announced date.
    await fetchWith(item(new Date(Date.now() + 86_400_000)));
    await fetchWith(item(new Date(Date.now() - 60_000)));
    expect(date()).toEqual(first);
  });

  it("resumes a paused feed when a new subscriber's first fetch succeeds", async () => {
    t.exec("UPDATE feeds SET status = 'paused' WHERE id = ?", feedId);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(rss("", ""), { status: 200 })));
    await runFetchFeed({ DB: t.db } as unknown as Env, feedId, "initial");
    expect(t.rows("SELECT status FROM feeds WHERE id = ?", feedId)).toEqual([{ status: "active" }]);
  });

  it("looks for the favicon once a day", async () => {
    const xml = rss("<link>https://example.com/</link>", "");
    const homePageRequests = () =>
      vi.mocked(fetch).mock.calls.filter(([url]) => url === "https://example.com/").length;

    await fetchWith(xml);
    expect(homePageRequests()).toBe(1);
    await fetchWith(xml);
    expect(homePageRequests()).toBe(0);

    t.exec("UPDATE feed_fetch_states SET last_fetched_at = '2020-01-01T00:00:00.000Z'");
    await fetchWith(xml);
    expect(homePageRequests()).toBe(1);
  });

  it("reports why the stored URL failed, not its trailing-slash variant", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      new Response("", { status: url.endsWith("/") ? 404 : 503 })));
    await runFetchFeed({ DB: t.db } as unknown as Env, feedId, "refresh");
    expect(t.rows<{ last_error: string }>("SELECT last_error FROM feed_fetch_states")[0]!.last_error)
      .toBe("feed responded with status 503");
  });
});
