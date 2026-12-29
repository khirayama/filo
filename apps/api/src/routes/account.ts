import { isAPIError } from "better-auth/api";
import { Hono, type Context } from "hono";
import { createBetterAuth } from "../betterAuth";
import { requireUser, verifyAuthUserId, type AppContext } from "../lib/auth";
import { ApiError, errors } from "../lib/errors";
import { userLanguage } from "../lib/languages";
import { webOrigin } from "../lib/origin";
import { enforceRateLimit, rateLimitRoute } from "../lib/rateLimit";
import { nowIso, randomToken, toIso } from "../lib/util";
import { emailChangeNotice, sendMail } from "../mail";

interface DeletionJobRow {
  id: number;
  status: string;
  deletion_token: string | null;
  last_error: string | null;
  attempt_count: number;
  created_at: string;
}

async function readBody(c: Context<AppContext>): Promise<Record<string, unknown>> {
  const body = await c.req.json<unknown>().catch(() => null);
  if (!body || typeof body !== "object") throw errors.validation();
  return body as Record<string, unknown>;
}

function passwordOf(body: Record<string, unknown>, field = "password"): string {
  const value = body[field];
  if (typeof value !== "string" || value.length === 0) {
    throw new ApiError(400, "invalid_password", "Current password is required");
  }
  return value;
}

// Better Auth's error for a request made on the user's behalf, in this API's shape.
const PASSED_CODES = ["invalid_password", "password_too_short", "password_too_long"];
function accountError(error: unknown): unknown {
  if (!isAPIError(error)) return error;
  if (error.statusCode === 401) return errors.unauthorized();
  const code = error.body?.code?.toLowerCase() ?? "";
  return PASSED_CODES.includes(code)
    ? new ApiError(400, code, error.body?.message ?? "The account could not be changed")
    : errors.validation(error.body?.message);
}

// Passwords are guessable here as they are at sign-in, so the same limiter applies.
async function limitPasswordAttempts(c: Context<AppContext>, authUserId: string): Promise<void> {
  await enforceRateLimit(c.env.AUTH_RATE_LIMITER, [
    "account",
    c.req.header("CF-Connecting-IP") ?? "unknown-ip",
    authUserId,
  ]);
}

// Every change asks for the current password, so a session alone is not enough.
// deletion-status also accepts a deletionToken to track progress after sign-out.
export const accountRoutes = new Hono<AppContext>()
  .get("/", requireUser, async (c) => {
    const row = await c.env.DB.prepare("SELECT email FROM users WHERE id = ?")
      .bind(c.get("user").id)
      .first<{ email: string }>();
    return c.json({ data: { email: row?.email ?? "" } });
  })
  // Mails a link to the new address; the account moves when it is opened.
  .post("/email", requireUser, async (c) => {
    const { authUserId } = c.get("user");
    await limitPasswordAttempts(c, authUserId);
    const body = await readBody(c);
    const password = passwordOf(body);
    const newEmail = typeof body.newEmail === "string" ? body.newEmail.trim().toLowerCase() : "";

    const auth = createBetterAuth(c.env);
    const headers = c.req.raw.headers;
    const current = (await auth.api.getSession({ headers }))?.user.email;
    if (!current) throw errors.unauthorized();
    if (newEmail === current) throw new ApiError(400, "same_email", "This is already the account's address");
    try {
      await auth.api.verifyPassword({ body: { password }, headers });
      await auth.api.changeEmail({ body: { newEmail, callbackURL: `${webOrigin(c.env)}/email-changed` }, headers });
    } catch (error) {
      throw accountError(error);
    }
    const notice = emailChangeNotice(await userLanguage(c.env.DB, authUserId));
    c.executionCtx.waitUntil(sendMail(c.env, current, ...notice));
    return c.body(null, 204);
  })
  // Signs out everywhere else. This session keeps its token: replacing it would
  // sign the app out if the answer got lost.
  .post("/password", requireUser, async (c) => {
    await limitPasswordAttempts(c, c.get("user").authUserId);
    const body = await readBody(c);
    const currentPassword = passwordOf(body, "currentPassword");
    const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
    const auth = createBetterAuth(c.env);
    const headers = c.req.raw.headers;
    try {
      await auth.api.changePassword({ body: { currentPassword, newPassword }, headers });
      await auth.api.revokeOtherSessions({ headers });
    } catch (error) {
      throw accountError(error);
    }
    return c.body(null, 204);
  })
  .post("/delete", async (c) => {
    const headers = c.req.raw.headers;
    const authUserId = await verifyAuthUserId(c.env, headers);
    await limitPasswordAttempts(c, authUserId);
    const password = passwordOf(await readBody(c));
    try {
      await createBetterAuth(c.env).api.verifyPassword({ body: { password }, headers });
    } catch (error) {
      throw accountError(error);
    }

    const now = nowIso();

    // Idempotent: an active job for this user is reused.
    const active = await c.env.DB.prepare(
      "SELECT id, status, deletion_token, last_error, attempt_count, created_at FROM account_deletion_jobs WHERE auth_user_id = ? AND status IN ('pending', 'running') ORDER BY id DESC LIMIT 1"
    )
      .bind(authUserId)
      .first<DeletionJobRow>();
    if (active) {
      return c.json(
        { data: { status: active.status, deletionToken: active.deletion_token, queuedAt: toIso(active.created_at) } },
        202
      );
    }

    const user = await c.env.DB.prepare("SELECT id FROM users WHERE auth_user_id = ?")
      .bind(authUserId)
      .first<{ id: number }>();

    // Record tombstone + cleanup job before removing the auth identity.
    await c.env.DB.prepare(
      "INSERT INTO deleted_user_tombstones (auth_user_id, deleted_at, cleanup_status, updated_at) VALUES (?, ?, 'pending', ?) ON CONFLICT (auth_user_id) DO UPDATE SET cleanup_status = 'pending', updated_at = excluded.updated_at"
    )
      .bind(authUserId, now, now)
      .run();

    const token = randomToken("del");
    const job = await c.env.DB.prepare(
      "INSERT INTO account_deletion_jobs (user_id, auth_user_id, deletion_token, status, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?) RETURNING id, created_at"
    )
      .bind(user?.id ?? null, authUserId, token, now, now)
      .first<{ id: number; created_at: string }>();
    if (!job) throw errors.internal();

    await c.env.JOBS.send({ jobType: "account_deletion", deletionJobId: job.id, attempt: 1 });
    return c.json({ data: { status: "pending", deletionToken: token, queuedAt: toIso(job.created_at) } }, 202);
  })
  .get("/deletion-status", async (c) => {
    const token = c.req.query("deletionToken");
    let job: DeletionJobRow | null = null;

    if (token) {
      await enforceRateLimit(c.env.API_RATE_LIMITER, [
        c.req.header("CF-Connecting-IP") ?? "unknown-ip",
        "anonymous",
        rateLimitRoute(c.req.method, c.req.path),
      ]);
      job = await c.env.DB.prepare(
        "SELECT id, status, deletion_token, last_error, attempt_count, created_at FROM account_deletion_jobs WHERE deletion_token = ?"
      )
        .bind(token)
        .first<DeletionJobRow>();
      if (!job) throw errors.notFound();
    } else {
      const authUserId = await verifyAuthUserId(c.env, c.req.raw.headers);
      await enforceRateLimit(c.env.API_RATE_LIMITER, [
        c.req.header("CF-Connecting-IP") ?? "unknown-ip",
        authUserId,
        rateLimitRoute(c.req.method, c.req.path),
      ]);
      job = await c.env.DB.prepare(
        "SELECT id, status, deletion_token, last_error, attempt_count, created_at FROM account_deletion_jobs WHERE auth_user_id = ? ORDER BY id DESC LIMIT 1"
      )
        .bind(authUserId)
        .first<DeletionJobRow>();
      if (!job) return c.json({ data: { status: "none" } });
    }

    const response: Record<string, unknown> = { status: job.status };
    if (job.status === "failed") {
      response.retryable = true;
      response.errorCode = "account_deletion_failed";
    }
    return c.json({ data: response });
  });
