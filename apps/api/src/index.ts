import { Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import type { Env, JobMessage } from "./env";
import { runAccountDeletion } from "./jobs/accountDeletion";
import { runFetchFeed } from "./jobs/fetchFeed";
import { runExtractContent } from "./jobs/extractContent";
import { runOpmlImport } from "./jobs/opmlImport";
import { requireAdmin, requireUser, type AppContext } from "./lib/auth";
import { ApiError, errors } from "./lib/errors";
import { resolveCorsOrigin } from "./lib/origin";
import { enforceRateLimit, rateLimitRoute } from "./lib/rateLimit";
import { nowIso } from "./lib/util";
import { createBetterAuth } from "./betterAuth";
import { handleMcp } from "./mcp";
import { accountRoutes } from "./routes/account";
import { adminRoutes } from "./routes/admin";
import { apiTokenRoutes } from "./routes/apiTokens";
import { articleRoutes } from "./routes/articles";
import { bootstrapRoutes } from "./routes/bootstrap";
import { contentRoutes } from "./routes/content";
import { opmlRoutes } from "./routes/opml";
import { settingsRoutes } from "./routes/settings";
import { statusRoutes } from "./routes/status";
import { subscriptionRoutes } from "./routes/subscriptions";
import { tagRoutes } from "./routes/tags";

const app = new Hono<{ Bindings: Env; Variables: { requestId: string } }>();

const rateLimitUserRequests: MiddlewareHandler<AppContext> = async (c, next) => {
  const user = c.get("user");
  await enforceRateLimit(c.env.API_RATE_LIMITER, [
    c.req.header("CF-Connecting-IP") ?? "unknown-ip",
    String(user.id),
    rateLimitRoute(c.req.method, c.req.path),
  ]);
  await next();
};

const ALLOWED_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const ALLOWED_HEADERS = ["Authorization", "Content-Type", "X-Request-Id"];

app.use(
  "*",
  cors({
    origin: (origin, c) => resolveCorsOrigin(origin, c.env.CORS_ALLOWED_ORIGINS, c.env.APP_ENV),
    allowHeaders: ALLOWED_HEADERS,
    allowMethods: ALLOWED_METHODS,
    credentials: true,
    exposeHeaders: ["X-Request-Id", "set-auth-token"],
  }),
);

// Production web sessions use SameSite=None so the supported Pages origin
// can call the API. CORS alone does not stop a browser from sending a
// credentialed cross-site mutation, so cookie-authenticated writes must also
// come from an explicitly trusted origin. Bearer clients do not rely on this
// browser CSRF boundary.
app.use("/api/v1/*", async (c, next) => {
  const safeMethod = c.req.method === "GET" || c.req.method === "HEAD" || c.req.method === "OPTIONS";
  const usesCookieSession = Boolean(c.req.header("Cookie")) && !c.req.header("Authorization");
  if (usesCookieSession && !safeMethod) {
    const origin = resolveCorsOrigin(c.req.header("Origin"), c.env.CORS_ALLOWED_ORIGINS, c.env.APP_ENV);
    if (!origin) throw errors.forbidden();
  }
  await next();
});

app.use("*", async (c, next) => {
  const requestId = c.req.header("X-Request-Id") ?? crypto.randomUUID();
  c.set("requestId", requestId);
  await next();
  c.res.headers.set("X-Request-Id", requestId);
  if (!c.res.headers.has("Cache-Control")) c.res.headers.set("Cache-Control", "no-store");
});

app.onError((error, c) => {
  if (error instanceof ApiError) {
    return c.json({ error: { code: error.code, message: error.message } }, error.status as 400);
  }
  console.error("unhandled error:", error);
  return c.json({ error: { code: "internal_error", message: "Unexpected server error" } }, 500);
});

app.notFound((c) => c.json({ error: { code: "resource_not_found", message: "Resource not found" } }, 404));

app.get("/api/v1/health", (c) => c.json({ data: { status: "ok", environment: c.env.APP_ENV, time: nowIso() } }));

app.use("/api/auth/*", async (c, next) => {
  await enforceRateLimit(c.env.AUTH_RATE_LIMITER, [
    "auth",
    c.req.header("CF-Connecting-IP") ?? "unknown-ip",
    rateLimitRoute(c.req.method, c.req.path),
  ]);
  await next();
});
// These go through /api/v1/account, which always asks for the password.
const ACCOUNT_CHANGE_PATHS = ["change-email", "change-password", "delete-user", "send-verification-email"];
app.on(["GET", "POST"], "/api/auth/*", async (c) => {
  const action = c.req.path.slice("/api/auth/".length).split("/")[0]!;
  if (ACCOUNT_CHANGE_PATHS.includes(action)) throw errors.notFound();
  const auth = createBetterAuth(c.env);
  return auth.handler(c.req.raw);
});

// AI tools authenticate with an API token, which no other route accepts.
app.all("/mcp", handleMcp);

// account deletion-status accepts a deletionToken without an active session
app.route("/api/v1/account", accountRoutes);

// Core routes — require user auth
const authed = new Hono<AppContext>();
authed.use("*", requireUser);
authed.use("*", rateLimitUserRequests);
authed.route("/bootstrap", bootstrapRoutes);
authed.route("/settings", settingsRoutes);
authed.route("/subscriptions", subscriptionRoutes);
authed.route("/tags", tagRoutes);
authed.route("/articles", articleRoutes);
authed.route("/articles", contentRoutes);
authed.route("/opml", opmlRoutes);
authed.route("/status", statusRoutes);
authed.route("/api-tokens", apiTokenRoutes);

const admin = new Hono<AppContext>();
admin.use("*", requireUser, requireAdmin);
admin.route("/", adminRoutes);
authed.route("/admin", admin);

app.route("/api/v1", authed);

async function handleJob(env: Env, message: JobMessage): Promise<void> {
  switch (message.jobType) {
    case "extract_content":
      await runExtractContent(env, message.articleId);
      return;
    case "fetch_feed":
      await runFetchFeed(env, message.feedId, message.reason);
      return;
    case "opml_import":
      await runOpmlImport(env, message.opmlJobId);
      return;
    case "account_deletion":
      await runAccountDeletion(env, message.deletionJobId);
      return;
  }
}

const scheduledTasks: Record<string, (env: Env) => Promise<void>> = {
  // Refresh active feeds whose per-feed cooldown has elapsed. The cooldown is
  // calculated by runFetchFeed from each feed's cadence. A feed nobody
  // subscribes to any more is left alone; it resumes when someone subscribes.
  async refreshDueFeeds(env) {
    const now = nowIso();
    const activeJobFreshAfter = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { results: dueFeeds } = await env.DB.prepare(
      `SELECT f.id
       FROM feeds f
       LEFT JOIN feed_fetch_states fs ON fs.feed_id = f.id
       WHERE f.status = 'active'
         AND (fs.next_fetch_after IS NULL OR fs.next_fetch_after <= ?)
         AND EXISTS (SELECT 1 FROM subscriptions s WHERE s.feed_id = f.id)
         AND NOT EXISTS (
           SELECT 1 FROM feed_jobs fj
           WHERE fj.feed_id = f.id
             AND fj.status IN ('pending', 'running')
             AND fj.updated_at > ?
         )
       ORDER BY fs.next_fetch_after IS NOT NULL, fs.next_fetch_after
       LIMIT 200`,
    )
      .bind(now, activeJobFreshAfter)
      .all<{ id: number }>();

    const feedMessages = dueFeeds.map((feed) => ({
      body: { jobType: "fetch_feed" as const, feedId: feed.id, reason: "refresh" as const, attempt: 1 },
    }));
    for (let i = 0; i < feedMessages.length; i += 100) {
      await env.JOBS.sendBatch(feedMessages.slice(i, i + 100));
    }
  },

  // Retry recoverable account deletion jobs (max 5 attempts), including ones
  // left pending or running because the queue message was lost.
  async retryAccountDeletions(env) {
    const stalledBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { results: retryable } = await env.DB.prepare(
      `SELECT id FROM account_deletion_jobs
       WHERE attempt_count < 5
         AND (status = 'failed' OR (status IN ('pending', 'running') AND updated_at < ?))
       LIMIT 10`,
    ).bind(stalledBefore).all<{ id: number }>();
    if (retryable.length === 0) return;
    await env.JOBS.sendBatch(retryable.map((job) => ({
      body: { jobType: "account_deletion" as const, deletionJobId: job.id, attempt: 1 },
    })));
  },

  // Operational logs are useful for diagnosis, but must not grow with every
  // scheduled fetch forever. Delete in bounded batches so the cleanup itself
  // cannot create a large D1 read/write spike.
  async expireFetchLogs(env) {
    const logRetentionBefore = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare("DELETE FROM feed_fetch_logs WHERE started_at < ? LIMIT 500")
      .bind(logRetentionBefore)
      .run();
  },

  // An import advances with every message, so one that stood still for an hour
  // lost its message. End it, or the client would wait for it forever.
  async failStalledOpmlImports(env) {
    const now = nowIso();
    const stalledBefore = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    await env.DB.prepare(
      `UPDATE opml_import_jobs
       SET status = 'failed', source_xml = NULL, updated_at = ?, finished_at = ?,
           failure_summary_json = json_insert(COALESCE(failure_summary_json, '[]'), '$[#]',
             json_object('feedUrl', '-', 'reason', 'import stopped before it finished'))
       WHERE status IN ('pending', 'running') AND updated_at < ?`,
    ).bind(now, now, stalledBefore).run();
  },

  // Re-enqueue extraction jobs left pending if an API request stopped between
  // reserving the row and successfully sending to Queues. A page that is still
  // pending three hours after it was requested keeps failing: give up on it.
  async recoverContentExtractions(env) {
    const requestedBefore = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare(
      `UPDATE article_contents SET status = 'error', error_message = 'extraction did not finish', updated_at = ?
       WHERE status = 'pending' AND created_at < ?`,
    ).bind(nowIso(), requestedBefore).run();
    const extractionRecoveryBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const recoveredExtractions = await env.DB.prepare(
      `UPDATE article_contents
       SET updated_at = ?
       WHERE article_id IN (
         SELECT article_id FROM article_contents
         WHERE status = 'pending' AND updated_at < ?
         ORDER BY updated_at ASC
         LIMIT 100
       )
       RETURNING article_id`,
    ).bind(nowIso(), extractionRecoveryBefore).all<{ article_id: number }>();
    const extractionMessages = recoveredExtractions.results.map((row) => ({
      body: { jobType: "extract_content" as const, articleId: row.article_id },
    }));
    if (extractionMessages.length > 0) await env.JOBS.sendBatch(extractionMessages);
  },

  // Article content is a short-lived fallback cache. Reads refresh updated_at
  // (at most daily), so this removes entries about seven days after last use.
  async expireArticleContents(env) {
    const contentRetentionBefore = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare(
      "DELETE FROM article_contents WHERE status IN ('ready', 'error') AND updated_at < ? LIMIT 500",
    ).bind(contentRetentionBefore).run();
  },
};

export default {
  fetch: app.fetch,

  async queue(batch: MessageBatch<JobMessage>, env: Env): Promise<void> {
    for (const message of batch.messages) {
      try {
        await handleJob(env, message.body);
        message.ack();
      } catch (error) {
        console.error(`job ${message.body.jobType} failed:`, error);
        message.retry({ delaySeconds: 60 });
      }
    }
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // Each maintenance task is independent: one failing must not skip the rest.
    ctx.waitUntil(
      Promise.allSettled(Object.entries(scheduledTasks).map(async ([name, task]) => {
        try {
          await task(env);
        } catch (error) {
          console.error(`scheduled task ${name} failed:`, error);
        }
      })),
    );
  },
} satisfies ExportedHandler<Env, JobMessage>;
