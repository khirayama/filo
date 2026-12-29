import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeCursor, encodeCursor } from "../src/lib/cursor";
import { discoverFeed } from "../src/lib/discovery";
import { dedupeKeyFor, discoverFeedUrlsInHtml, parseFeed } from "../src/lib/feed";
import { canonicalizeFeedUrl, canonicalizeUrl, safeCanonicalUrl, safeFetch, safeHttpUrl } from "../src/lib/net";
import { buildOpml, parseOpml } from "../src/lib/opml";
import { htmlToText, normalizeTagName, parseId, previewFrom } from "../src/lib/util";

describe("cursor", () => {
  it("round-trips and rejects another sort", () => {
    const cursor = encodeCursor("published_at_desc", { ts: "2026-05-10T22:00:00Z", id: 42, r: 0 });
    const decoded = decodeCursor("published_at_desc", cursor);
    expect(decoded).toEqual({ ts: "2026-05-10T22:00:00Z", id: 42, r: 0 });
    expect(() => decodeCursor("fetched_at_desc", cursor)).toThrow(expect.objectContaining({ code: "invalid_cursor" }));
  });

  it("still reads cursors issued with a signature", () => {
    const cursor = encodeCursor("published_at_desc", { ts: "2026-05-10T22:00:00Z", id: 42, r: 0 });
    expect(decodeCursor("published_at_desc", `${cursor}.c2lnbmF0dXJl`)).toEqual({ ts: "2026-05-10T22:00:00Z", id: 42, r: 0 });
  });

  it("rejects malformed cursors", () => {
    const valid = { s: "published_at_desc", o: "unread_first", ts: "2026-05-10T22:00:00Z", id: 42, r: 0 };
    const raw = ["", "%%%", btoa("not json"), btoa("null"), btoa("[]")];
    const broken = [{ ts: "yesterday" }, { ts: {} }, { id: "42" }, { id: 1.5 }, { r: 2 }].map((change) => btoa(JSON.stringify({ ...valid, ...change })));
    for (const cursor of [...raw, ...broken]) {
      expect(() => decodeCursor("published_at_desc", cursor), cursor).toThrow(expect.objectContaining({ code: "invalid_cursor" }));
    }
  });

  it("supports the null published_at tail", () => {
    const cursor = encodeCursor("published_at_desc", { ts: null, id: 7, r: 1 });
    expect(decodeCursor("published_at_desc", cursor)).toEqual({ ts: null, id: 7, r: 1 });
  });

  it("binds pagination cursors to the selected read order", () => {
    const cursor = encodeCursor("published_at_desc", { ts: "2026-05-10T22:00:00Z", id: 42, r: 1 }, "read_first");
    expect(decodeCursor("published_at_desc", cursor, "read_first")).toEqual({
      ts: "2026-05-10T22:00:00Z",
      id: 42,
      r: 1,
    });
    expect(() => decodeCursor("published_at_desc", cursor, "unread_first")).toThrow(expect.objectContaining({ code: "invalid_cursor" }));
  });

  it("supports a cursor without read-state ordering", () => {
    const cursor = encodeCursor("published_at_desc", { ts: "2026-05-10T22:00:00Z", id: 42, r: 0 }, "none");
    expect(decodeCursor("published_at_desc", cursor, "none")).toEqual({
      ts: "2026-05-10T22:00:00Z",
      id: 42,
      r: 0,
    });
  });
});

describe("feed parsing", () => {
  it("parses RSS 2.0", () => {
    const feed = parseFeed(`<?xml version="1.0"?>
      <rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
        <title>Example</title><link>https://example.com</link><description>desc</description>
        <atom:link rel="self" type="application/rss+xml" href="https://example.com/feed/" />
        <item><title>Post 1</title><link>https://example.com/1</link><guid>g1</guid>
          <pubDate>Mon, 11 May 2026 10:00:00 GMT</pubDate><description>summary</description></item>
      </channel></rss>`);
    expect(feed?.title).toBe("Example");
    expect(feed?.items).toHaveLength(1);
    expect(feed?.items[0]?.guid).toBe("g1");
    expect(feed?.items[0]?.publishedAt).toBe("2026-05-11T10:00:00.000Z");
    expect(feed?.selfUrl).toBe("https://example.com/feed/");
  });

  it("parses Atom", () => {
    const feed = parseFeed(`<?xml version="1.0"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Atom Feed</title>
        <link rel="alternate" href="https://example.com"/>
        <entry><id>tag:1</id><title>Entry</title>
          <link rel="alternate" href="https://example.com/e1"/>
          <updated>2026-05-11T10:00:00Z</updated>
          <content type="html">&lt;p&gt;hello&lt;/p&gt;</content></entry>
      </feed>`);
    expect(feed?.title).toBe("Atom Feed");
    expect(feed?.items[0]?.url).toBe("https://example.com/e1");
    expect(feed?.items[0]?.guid).toBe("tag:1");
  });

  it("builds dedupe keys with guid > url > hash priority", async () => {
    const base = { title: "T", author: null, summary: null, contentHtml: null, publishedAt: null };
    expect(await dedupeKeyFor({ ...base, guid: "g", url: "u" }, "https://x/1")).toBe("guid:g");
    expect(await dedupeKeyFor({ ...base, guid: null, url: "http://X/1/?utm_source=a" }, "https://x/1")).toBe("url:https://x/1");
    // Entries of one changelog page differ only by their anchor.
    expect(await dedupeKeyFor({ ...base, guid: null, url: "https://x/1#v2" }, "https://x/1")).toBe("url:https://x/1#v2");
    const hashed = await dedupeKeyFor({ ...base, guid: null, url: null }, null);
    expect(hashed).toMatch(/^hash:[0-9a-f]{64}$/);
  });

  it("discovers feed links in HTML", () => {
    const html = `<html><head>
      <link rel="alternate" type="application/rss+xml" href="/feed.xml">
      <link rel="stylesheet" href="/style.css">
    </head></html>`;
    expect(discoverFeedUrlsInHtml(html, "https://example.com/page")).toEqual(["https://example.com/feed.xml"]);
  });
});

describe("feed text", () => {
  const rssItem = (item: string) =>
    parseFeed(`<rss version="2.0"><channel><title>T</title><item>${item}</item></channel></rss>`)!.items[0]!;

  it.each([
    ["1.10", "1.10"],
    ["true", "true"],
    ["<![CDATA[AT&amp;T&#8217;s <em>new</em> plan]]>", "AT&T’s new plan"],
    ["Centering a &lt;div&gt;", "Centering a <div>"],
  ])("reads the title %s", (raw, expected) => {
    expect(rssItem(`<title>${raw}</title>`).title).toBe(expected);
  });

  it("removes inline markup from Atom HTML titles", () => {
    const feed = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title>
      <entry><id>1</id><title type="html">&lt;b&gt;Release&lt;/b&gt; 2.10</title></entry></feed>`)!;
    expect(feed.items[0]!.title).toBe("Release 2.10");
  });

  it("uses a permalink guid when the item has no link", () => {
    expect(rssItem("<guid>https://example.com/a</guid>").url).toBe("https://example.com/a");
    expect(rssItem('<guid isPermaLink="false">https://example.com/a</guid>').url).toBeNull();
    expect(rssItem("<guid>post-1</guid>").url).toBeNull();
  });
});

describe("feed discovery", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses a same-origin RSS self URL without stripping its trailing slash", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          `<?xml version="1.0"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
            <title>Example</title><link>https://example.com/blog</link>
            <atom:link rel="self" type="application/rss+xml" href="https://example.com/blog/feed/" />
            <item><title>Post</title><link>https://example.com/blog/post</link></item>
          </channel></rss>`,
          { headers: { "Content-Type": "application/rss+xml" } },
        ),
      ),
    );

    const discovered = await discoverFeed("https://example.com/blog/feed");

    expect(discovered.feedUrl).toBe("https://example.com/blog/feed/");
  });

  it("resolves feed links against the page a redirect ended on", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.host === "example.com") {
        return new Response(null, { status: 301, headers: { Location: "https://www.example.org/blog/" } });
      }
      if (url.pathname === "/blog/feed" && url.search === "?a=1&b=2") {
        return new Response("<rss version=\"2.0\"><channel><title>Moved</title></channel></rss>");
      }
      if (url.pathname === "/blog/") {
        return new Response('<link rel="alternate" type="application/rss+xml" href="feed?a=1&amp;b=2">');
      }
      return new Response("", { status: 404 });
    }));
    expect((await discoverFeed("https://example.com/")).feedUrl).toBe("https://www.example.org/blog/feed?a=1&b=2");
  });

  it("recovers a feed link from an HTML error page", async () => {
    const feedXml = `<?xml version="1.0"?><rss version="2.0"><channel>
      <title>Recovered feed</title><link>https://example.com</link>
      <item><title>Entry</title></item>
    </channel></rss>`;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) =>
        Promise.resolve(
          url === "https://example.com/feed.xml"
            ? new Response(feedXml, { headers: { "Content-Type": "application/rss+xml" } })
            : new Response(
                '<html><head><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head></html>',
                { status: 404, headers: { "Content-Type": "text/html" } },
              ),
        ),
      ),
    );

    const discovered = await discoverFeed("https://example.com/old/feed/");

    expect(discovered.feedUrl).toBe("https://example.com/feed.xml");
    expect(discovered.parsed.title).toBe("Recovered feed");
  });

  it("keeps the fetched URL when the self link points at a non-feed page", async () => {
    // agenda-note.com pattern: the Atom feed's rel="self" names the HTML homepage
    const feedXml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
      <title>Example</title>
      <link rel="self" href="https://example.com/"/>
      <entry><id>tag:1</id><title>Entry</title></entry>
    </feed>`;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) =>
        Promise.resolve(
          url === "https://example.com/RSS.rdf"
            ? new Response(feedXml, { headers: { "Content-Type": "application/xml" } })
            : new Response("<html><body>home</body></html>", { headers: { "Content-Type": "text/html" } }),
        ),
      ),
    );

    const discovered = await discoverFeed("https://example.com/RSS.rdf");

    expect(discovered.feedUrl).toBe("https://example.com/RSS.rdf");
  });

  it("follows a self link that itself serves a feed", async () => {
    const feedAt = (self: string) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
      <title>Example</title>
      <link rel="self" href="${self}"/>
      <entry><id>tag:1</id><title>Entry</title></entry>
    </feed>`;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(feedAt("https://example.com/atom.xml"), { headers: { "Content-Type": "application/xml" } }),
        ),
      ),
    );

    const discovered = await discoverFeed("https://example.com/feed");

    expect(discovered.feedUrl).toBe("https://example.com/atom.xml");
  });
});

describe("safeFetch redirects", () => {
  afterEach(() => vi.unstubAllGlobals());

  const redirect = (status: number, location: string) =>
    new Response(null, { status, headers: { Location: location } });

  it("reports a permanent move with the final URL", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(redirect(301, "https://new.example.com/feed"))
        .mockResolvedValueOnce(new Response("ok")),
    );
    const result = await safeFetch("https://old.example.com/feed");
    expect(result.response.ok).toBe(true);
    expect(result.finalUrl).toBe("https://new.example.com/feed");
    expect(result.permanentRedirect).toBe(true);
  });

  it("does not treat a chain containing a temporary redirect as a move", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(redirect(301, "https://cdn.example.com/feed"))
        .mockResolvedValueOnce(redirect(302, "https://origin.example.com/feed"))
        .mockResolvedValueOnce(new Response("ok")),
    );
    const result = await safeFetch("https://old.example.com/feed");
    expect(result.finalUrl).toBe("https://origin.example.com/feed");
    expect(result.permanentRedirect).toBe(false);
  });

  it("reports no move for a direct response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("ok")));
    const result = await safeFetch("https://example.com/feed");
    expect(result.finalUrl).toBe("https://example.com/feed");
    expect(result.permanentRedirect).toBe(false);
  });

  it("retries a transient transport failure", async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("connection reset"))
      .mockResolvedValueOnce(new Response("ok"));
    vi.stubGlobal("fetch", fetch);

    const result = await safeFetch("https://example.com/feed", { retryDelayMs: 0 });

    expect(result.response.ok).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not retry blocked URLs", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(safeFetch("http://localhost/feed", { retryDelayMs: 0 })).rejects.toMatchObject({
      code: "feed_unreachable",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("canonicalizeUrl", () => {
  it("strips tracking params, lowercases host, removes trailing slash", () => {
    expect(canonicalizeUrl("https://Example.com:443/Path/?utm_source=x&a=1&fbclid=y")).toBe(
      "https://example.com/Path?a=1"
    );
  });

  it("preserves trailing slashes for feed endpoints", () => {
    expect(canonicalizeFeedUrl("https://Example.com:443/Path/?utm_source=x&a=1&fbclid=y")).toBe(
      "https://example.com/Path/?a=1"
    );
  });

  it.each(["javascript:alert(1)", "data:text/html,hello", "file:///etc/passwd", "mailto:a@example.com"])(
    "rejects non-http URLs: %s",
    (url) => {
      expect(() => canonicalizeUrl(url)).toThrow();
      expect(safeCanonicalUrl(url)).toBeNull();
      expect(safeHttpUrl(url)).toBeNull();
    },
  );

  it("only exposes http(s) URLs to clients", () => {
    expect(safeHttpUrl("https://example.com/article")).toBe("https://example.com/article");
    expect(safeCanonicalUrl("/article", "https://example.com/feed")).toBe("https://example.com/article");
    expect(safeCanonicalUrl("javascript:alert(1)", "https://example.com/feed")).toBeNull();
  });

  it("keeps site URLs as published apart from resolving and scheme checks", () => {
    expect(safeHttpUrl("http://example.com/blog/?page=1", "https://example.com/feed")).toBe(
      "http://example.com/blog/?page=1",
    );
    expect(safeHttpUrl("/blog/", "https://example.com/feed.xml")).toBe("https://example.com/blog/");
    expect(safeHttpUrl("javascript:alert(1)", "https://example.com/feed")).toBeNull();
  });
});

describe("opml", () => {
  it("parses folders as tags and round-trips through export", () => {
    const xml = `<?xml version="1.0"?><opml version="2.0"><head/><body>
      <outline text="Tech">
        <outline type="rss" text="Blog A" xmlUrl="https://a.example/feed" htmlUrl="https://a.example"/>
      </outline>
      <outline type="rss" text="Blog B" xmlUrl="https://b.example/feed"/>
    </body></opml>`;
    const { outlines, total } = parseOpml(xml);
    expect(total).toBe(2);
    expect(outlines[0]).toEqual({ feedUrl: "https://a.example/feed", siteUrl: "https://a.example", title: "Blog A", tagNames: ["Tech"] });
    expect(outlines[1]?.tagNames).toEqual([]);
    expect(outlines[1]?.siteUrl).toBeNull();

    const exported = buildOpml([
      { title: "Blog A", feedUrl: "https://a.example/feed", siteUrl: "https://a.example", tagNames: ["Tech"] },
      { title: "Blog <B>", feedUrl: "https://b.example/feed", siteUrl: null, tagNames: [] },
    ]);
    expect(exported).toContain('text="Tech"');
    expect(exported).toContain("Blog &lt;B&gt;");
    const reparsed = parseOpml(exported);
    expect(reparsed.total).toBe(2);
    expect(reparsed.outlines[0]?.tagNames).toEqual(["Tech"]);
  });
});

describe("util", () => {
  it("converts html to text", () => {
    expect(htmlToText("<p>Hello <b>world</b></p><script>alert(1)</script>")).toBe("Hello world");
  });
  it("decodes entities once", () => {
    expect(htmlToText("<p>&iquest;Qu&eacute;?&nbsp;&mdash; &amp;lt;b&amp;gt; &unknown;</p>")).toBe("¿Qué? — &lt;b&gt; &unknown;");
  });
  it("preserves meaningful img alt text", () => {
    expect(htmlToText('<p>See <img src="x.png" alt="chart showing growth"> below</p>')).toBe(
      "See chart showing growth below"
    );
  });
  it("discards short or empty img alt text", () => {
    expect(htmlToText('<p>A<img alt="">B<img alt="ico">C<img src="x.png">D</p>')).toBe("A B C D");
  });
  it("normalizes tag names", () => {
    expect(normalizeTagName(" ＡＩ ")).toBe("ai");
  });
  it("builds preview text", () => {
    expect(previewFrom("  hello\n world  ")).toBe("hello world");
    expect(previewFrom("x".repeat(300))?.length).toBe(201);
    expect(previewFrom("")).toBeNull();
  });
  it("rejects ids that cannot be represented exactly", () => {
    expect(parseId("42")).toBe(42);
    expect(() => parseId("-1")).toThrow();
    expect(() => parseId("1.5")).toThrow();
    expect(() => parseId("99999999999999999999")).toThrow();
  });
});
