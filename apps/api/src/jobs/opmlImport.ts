import type { Env } from "../env";
import { discoverFeed } from "../lib/discovery";
import { parseOpml, type OpmlOutline } from "../lib/opml";
import { canonicalizeFeedUrl } from "../lib/net";
import { createSubscription, findOrCreateFeed } from "../lib/subscriptions";
import { nowIso } from "../lib/util";

interface OpmlJobRow {
  id: number;
  user_id: number;
  status: string;
  source_xml: string | null;
  created_count: number;
  skipped_count: number;
  failed_count: number;
  failure_summary_json: string | null;
}

interface ImportFailure {
  feedUrl: string;
  reason: string;
}

const MAX_FAILURE_SUMMARY = 50;

// One Worker invocation may run 50 D1 queries and 50 external fetches on
// Workers Free, and one new feed takes about ten queries and several fetches.
// Each message therefore imports a few outlines and enqueues the next one.
export const OUTLINES_PER_MESSAGE = 3;

async function importOutline(env: Env, userId: number, outline: OpmlOutline): Promise<"created" | "skipped"> {
  let feedUrl: string;
  try {
    feedUrl = canonicalizeFeedUrl(outline.feedUrl);
  } catch {
    throw new Error("invalid feed URL");
  }

  let feedId = (await env.DB.prepare("SELECT id FROM feeds WHERE feed_url = ?")
    .bind(feedUrl)
    .first<{ id: number }>())?.id;
  if (feedId === undefined) {
    let discovered: Awaited<ReturnType<typeof discoverFeed>> | null = null;
    let discoveryError: unknown = null;
    for (const inputUrl of [outline.feedUrl, outline.siteUrl]) {
      if (!inputUrl) continue;
      try {
        discovered = await discoverFeed(inputUrl);
        break;
      } catch (error) {
        discoveryError = error;
      }
    }
    if (!discovered) throw discoveryError instanceof Error ? discoveryError : new Error("feed discovery failed");
    feedId = await findOrCreateFeed(env.DB, discovered);
  }

  const subscriptionId = await createSubscription(env.DB, env.JOBS, userId, feedId, {
    customTitle: outline.title,
    tagNames: outline.tagNames,
  });
  return subscriptionId === null ? "skipped" : "created";
}

export async function runOpmlImport(env: Env, opmlJobId: number): Promise<void> {
  const job = await env.DB.prepare(
    `SELECT id, user_id, status, source_xml, created_count, skipped_count, failed_count, failure_summary_json
     FROM opml_import_jobs WHERE id = ?`,
  )
    .bind(opmlJobId)
    .first<OpmlJobRow>();
  if (!job || job.status === "completed" || job.status === "failed") return;

  let parsed: ReturnType<typeof parseOpml>;
  try {
    if (!job.source_xml) throw new Error("missing OPML payload");
    parsed = parseOpml(job.source_xml);
  } catch (error) {
    const now = nowIso();
    const failures: ImportFailure[] = [{ feedUrl: "-", reason: error instanceof Error ? error.message : "invalid OPML" }];
    await env.DB.prepare(
      `UPDATE opml_import_jobs SET status = 'failed', failure_summary_json = ?, source_xml = NULL,
         updated_at = ?, finished_at = ? WHERE id = ?`,
    ).bind(JSON.stringify(failures), now, now, opmlJobId).run();
    return;
  }

  // Every handled outline is in one of the counts, so their sum is the position.
  const position = job.created_count + job.skipped_count + job.failed_count;
  const counts = { created: job.created_count, skipped: job.skipped_count, failed: job.failed_count };
  const failures = JSON.parse(job.failure_summary_json ?? "[]") as ImportFailure[];

  for (const outline of parsed.outlines.slice(position, position + OUTLINES_PER_MESSAGE)) {
    try {
      counts[await importOutline(env, job.user_id, outline)]++;
    } catch (error) {
      counts.failed++;
      failures.push({ feedUrl: outline.feedUrl, reason: error instanceof Error ? error.message : "unknown error" });
    }
  }

  const done = position + OUTLINES_PER_MESSAGE >= parsed.outlines.length;
  const now = nowIso();
  // Queues deliver at least once. Only the run that advances the position goes
  // on, so a duplicate message neither counts outlines twice nor forks the job.
  const advanced = await env.DB.prepare(
    `UPDATE opml_import_jobs
     SET status = ?, total_count = ?, created_count = ?, skipped_count = ?, failed_count = ?,
         failure_summary_json = ?, source_xml = CASE WHEN ? THEN NULL ELSE source_xml END,
         updated_at = ?, finished_at = ?
     WHERE id = ? AND status IN ('pending', 'running')
       AND created_count + skipped_count + failed_count = ?
     RETURNING id`,
  )
    .bind(
      done ? "completed" : "running",
      parsed.total,
      counts.created,
      counts.skipped,
      counts.failed,
      JSON.stringify(failures.slice(0, MAX_FAILURE_SUMMARY)),
      done ? 1 : 0,
      now,
      done ? now : null,
      opmlJobId,
      position,
    )
    .first();
  if (advanced && !done) await env.JOBS.send({ jobType: "opml_import", opmlJobId, attempt: 1 });
}
