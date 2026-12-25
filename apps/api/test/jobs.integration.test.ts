import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env, JobMessage } from "../src/env";
import worker from "../src/index";
import { OUTLINES_PER_MESSAGE, runOpmlImport } from "../src/jobs/opmlImport";
import { createSubscription } from "../src/lib/subscriptions";
import { addArticles, createClient, createFeed, createUser, type TestUser } from "./support/app";
import { createTestD1, type TestD1 } from "./support/d1";

describe("background jobs", () => {
  let t: TestD1;
  let user: TestUser;
  let sent: JobMessage[];
  let env: Env;

  beforeEach(() => {
    t = createTestD1();
    user = createUser(t, "reader");
    sent = [];
    env = {
      DB: t.db,
      JOBS: {
        send: async (message: JobMessage) => { sent.push(message); },
        sendBatch: async (batch: Array<{ body: JobMessage }>) => { sent.push(...batch.map((m) => m.body)); },
      },
    } as unknown as Env;
  });

  async function runCron() {
    const pending: Promise<unknown>[] = [];
    await worker.scheduled({} as ScheduledController, env, {
      waitUntil: (promise: Promise<unknown>) => { pending.push(promise); },
    } as unknown as ExecutionContext);
    await Promise.all(pending);
  }

  describe("OPML import", () => {
    // The last outline has no valid URL; the others are feeds that already exist.
    const feedCount = OUTLINES_PER_MESSAGE * 2;

    interface OpmlRow { status: string; total_count: number; created_count: number; skipped_count: number; failed_count: number }
    const job = () => t.rows<OpmlRow>(
      "SELECT status, total_count, created_count, skipped_count, failed_count FROM opml_import_jobs",
    )[0]!;
    const importMessages = () => sent.filter((message) => message.jobType === "opml_import");

    beforeEach(() => {
      const urls = Array.from({ length: feedCount }, (_, i) => `https://example.com/${i}.xml`);
      for (const url of urls) createFeed(t, url);
      const outlines = [...urls, "not a url"].map((url) => `<outline xmlUrl="${url}"/>`).join("");
      t.exec(
        "INSERT INTO opml_import_jobs (user_id, source_xml) VALUES (?, ?)",
        user.id,
        `<opml version="2.0"><body>${outlines}</body></opml>`,
      );
    });

    it("imports a few outlines per message until the file is done", async () => {
      await runOpmlImport(env, 1);
      expect(job()).toMatchObject({ status: "running", created_count: OUTLINES_PER_MESSAGE });
      expect(importMessages()).toHaveLength(1);

      await runOpmlImport(env, 1);
      await runOpmlImport(env, 1);
      expect(job()).toEqual({
        status: "completed", total_count: feedCount + 1, created_count: feedCount, skipped_count: 0, failed_count: 1,
      });
      expect(importMessages()).toHaveLength(2);
      expect(t.rows("SELECT id FROM subscriptions")).toHaveLength(feedCount);
    });

    it("does not count outlines twice when a message is delivered twice at once", async () => {
      await Promise.all([runOpmlImport(env, 1), runOpmlImport(env, 1)]);
      const { created_count, skipped_count, failed_count } = job();
      expect(created_count + skipped_count + failed_count).toBe(OUTLINES_PER_MESSAGE);
      expect(importMessages()).toHaveLength(1);
    });
  });

  it("marks the first fetch failed when it cannot be queued", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const queue = { send: async () => { throw new Error("queue down"); } } as unknown as Queue<JobMessage>;
    const id = await createSubscription(t.db, queue, user.id, createFeed(t, "https://example.com/feed"), { customTitle: null });
    expect(id).not.toBeNull();
    expect(t.rows("SELECT initial_fetch_status AS status FROM subscriptions")).toEqual([{ status: "failed" }]);
  });

  it("retries failed and stalled account deletions from cron", async () => {
    const fresh = new Date().toISOString();
    const stale = new Date(Date.now() - 11 * 60 * 1000).toISOString();
    for (const [status, attempts, updatedAt] of [
      ["failed", 1, fresh], ["pending", 0, stale], ["running", 1, stale],
      ["pending", 0, fresh], ["failed", 5, stale], ["completed", 1, stale],
    ] as const) {
      t.exec(
        "INSERT INTO account_deletion_jobs (auth_user_id, deletion_token, status, attempt_count, updated_at) VALUES (?, ?, ?, ?, ?)",
        `${status}-${updatedAt}-${attempts}`, `${status}-${updatedAt}-${attempts}`, status, attempts, updatedAt,
      );
    }
    await runCron();
    expect(sent.map((message) => "deletionJobId" in message && message.deletionJobId)).toEqual([1, 2, 3]);
  });

  it("ends an OPML import that stopped advancing", async () => {
    const now = new Date().toISOString();
    const stalled = new Date(Date.now() - 61 * 60 * 1000).toISOString();
    for (const [status, updatedAt] of [["running", stalled], ["running", now], ["completed", stalled]] as const) {
      t.exec("INSERT INTO opml_import_jobs (user_id, status, source_xml, updated_at) VALUES (?, ?, '<opml/>', ?)", user.id, status, updatedAt);
    }
    await runCron();
    const rows = t.rows<{ status: string; source_xml: string | null; failure_summary_json: string | null }>(
      "SELECT status, source_xml, failure_summary_json FROM opml_import_jobs ORDER BY id",
    );
    expect(rows.map((row) => row.status)).toEqual(["failed", "running", "completed"]);
    expect(rows[0]!.source_xml).toBeNull();
    expect(JSON.parse(rows[0]!.failure_summary_json!)).toEqual([{ feedUrl: "-", reason: "import stopped before it finished" }]);
  });

  it("gives up on a page extraction that stays pending for three hours", async () => {
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000).toISOString();
    const [first, second] = addArticles(t, createFeed(t, "https://example.com/feed"), [{}, {}]);
    for (const [articleId, requestedAt] of [[first, ago(181)], [second, ago(60)]] as const) {
      t.exec("INSERT INTO article_contents (article_id, status, created_at, updated_at) VALUES (?, 'pending', ?, ?)", articleId, requestedAt, ago(30));
    }
    await runCron();
    expect(t.rows("SELECT article_id, status FROM article_contents ORDER BY article_id")).toEqual([
      { article_id: first, status: "error" }, { article_id: second, status: "pending" },
    ]);
    expect(sent).toEqual([{ jobType: "extract_content", articleId: second }]);
  });

  it("previews the summary even when the body is longer", async () => {
    const feedId = createFeed(t, "https://example.com/feed");
    const client = createClient(t, user);
    await client("GET", "/articles");
    t.exec("INSERT INTO subscriptions (user_id, feed_id, sort_order) VALUES (?, ?, 10)", user.id, feedId);
    addArticles(t, feedId, [{}]);
    const preview = async (summary: string) => {
      t.exec("UPDATE articles SET rss_summary = ?, rss_content_html = '<p>The whole body</p>'", summary);
      return (await client<{ data: Array<{ previewText: string }> }>("GET", "/articles")).body.data[0]!.previewText;
    };
    expect(await preview("<p>Short</p>")).toBe("Short");
    expect(await preview('<img src="x">')).toBe("The whole body");
  });

  it("previews a long article body without leaking cut-off markup", async () => {
    const feedId = createFeed(t, "https://example.com/feed");
    const client = createClient(t, user);
    await client("GET", "/articles");
    t.exec("INSERT INTO subscriptions (user_id, feed_id, sort_order) VALUES (?, ?, 10)", user.id, feedId);
    const [id] = addArticles(t, feedId, [{}]);
    const preview = async (html: string) => {
      t.exec("UPDATE articles SET rss_content_html = ? WHERE id = ?", html, id);
      const { body } = await client<{ data: Array<{ previewText: string }> }>("GET", "/articles");
      return body.data[0]!.previewText;
    };
    expect(await preview(`<p>Hello</p><img src="data:${"x".repeat(30_000)}">`)).toBe("Hello");
    expect(await preview(`<p>Hello</p><script>${"x".repeat(30_000)}</script>`)).toBe("Hello");
    expect(await preview("<p>1 < 2</p>")).toBe("1 < 2");
  });
});
