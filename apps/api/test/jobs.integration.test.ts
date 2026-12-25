import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env, JobMessage } from "../src/env";
import worker from "../src/index";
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
});
