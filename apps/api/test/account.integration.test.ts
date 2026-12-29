import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import worker from "../src/index";
import { noopJobs } from "./support/app";
import { createTestD1 } from "./support/d1";

const API = "http://localhost:8787";
const WEB = "http://localhost:5173";
const PASSWORD = "correct horse battery";

function setup() {
  const t = createTestD1();
  const env = {
    DB: t.db,
    JOBS: noopJobs,
    API_RATE_LIMITER: { limit: async () => ({ success: true }) },
    AUTH_RATE_LIMITER: { limit: async () => ({ success: true }) },
    APP_ENV: "development",
    APP_PUBLIC_URL: API,
    BETTER_AUTH_SECRET: "a-test-secret-with-32-characters!",
    CORS_ALLOWED_ORIGINS: WEB,
  } as unknown as Env;
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {} } as unknown as ExecutionContext;

  const call = async (method: string, path: string, options: { token?: string; body?: unknown } = {}) =>
    worker.fetch(
      new Request(path.startsWith("http") ? path : `${API}${path}`, {
        method,
        redirect: "manual",
        headers: {
          "Content-Type": "application/json",
          Origin: WEB,
          ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      }) as never,
      env,
      ctx,
    );

  const signUp = async (email = "reader@example.com") => {
    const response = await call("POST", "/api/auth/sign-up/email", { body: { email, password: PASSWORD, name: "r" } });
    expect(response.status).toBe(200);
    return response.headers.get("set-auth-token")!;
  };
  const signIn = (email: string, password: string) =>
    call("POST", "/api/auth/sign-in/email", { body: { email, password } });
  const mails: string[] = [];
  vi.spyOn(console, "info").mockImplementation((line: string) => void mails.push(line));
  return { t, call, signUp, signIn, mails, settle: () => Promise.all(pending) };
}

const codeOf = async (response: Response) => ((await response.json()) as { error: { code: string } }).error.code;

afterEach(() => void vi.restoreAllMocks());

describe("account", () => {
  it("returns the signed-in address", async () => {
    const { call, signUp } = setup();
    const token = await signUp();
    const response = await call("GET", "/api/v1/account", { token });
    expect(await response.json()).toEqual({ data: { email: "reader@example.com" } });
    expect((await call("GET", "/api/v1/account")).status).toBe(401);
  });

  it("moves the account when the link sent to the new address is opened", async () => {
    const { call, signUp, signIn, mails, settle } = setup();
    const token = await signUp();
    await call("PATCH", "/api/v1/settings", { token, body: { language: "en" } });
    const change = await call("POST", "/api/v1/account/email", { token, body: { newEmail: " New@example.com ", password: PASSWORD } });
    expect(change.status).toBe(204);
    await settle();
    expect(mails.map((mail) => mail.split("\n")[0])).toEqual([
      "[filo] mail to new@example.com: Filo: confirm your email address",
      "[filo] mail to reader@example.com: Filo: email address change requested",
    ]);
    const email = async () => ((await (await call("GET", "/api/v1/account", { token })).json()) as { data: { email: string } }).data.email;
    expect(await email()).toBe("reader@example.com");

    const opened = await call("GET", /https?:\/\/\S+/.exec(mails[0]!)![0]);
    expect([opened.status, opened.headers.get("location")]).toEqual([302, `${WEB}/email-changed`]);
    expect(await email()).toBe("new@example.com");
    expect((await signIn("new@example.com", PASSWORD)).status).toBe(200);
    expect((await signIn("reader@example.com", PASSWORD)).status).toBe(401);
  });

  it("refuses an email change without the password, to the same or to an invalid address", async () => {
    const { call, signUp, mails } = setup();
    const token = await signUp();
    const change = async (body: unknown) => codeOf(await call("POST", "/api/v1/account/email", { token, body }));
    expect(await change({ newEmail: "new@example.com" })).toBe("invalid_password");
    expect(await change({ newEmail: "new@example.com", password: "wrong password" })).toBe("invalid_password");
    expect(await change({ newEmail: "READER@example.com", password: PASSWORD })).toBe("same_email");
    expect(await change({ newEmail: "nonsense", password: PASSWORD })).toBe("validation_error");
    expect(mails).toEqual([]);
  });

  it("changes the password and signs out the other sessions only", async () => {
    const { call, signUp, signIn } = setup();
    const token = await signUp();
    const other = (await signIn("reader@example.com", PASSWORD)).headers.get("set-auth-token")!;
    const change = (body: unknown) => call("POST", "/api/v1/account/password", { token, body });
    expect(await codeOf(await change({ currentPassword: "wrong password", newPassword: "a new password" }))).toBe("invalid_password");
    expect(await codeOf(await change({ currentPassword: PASSWORD, newPassword: "short" }))).toBe("password_too_short");
    expect((await call("GET", "/api/v1/account", { token: other })).status).toBe(200);

    expect((await change({ currentPassword: PASSWORD, newPassword: "a new password" })).status).toBe(204);
    expect((await call("GET", "/api/v1/account", { token })).status).toBe(200);
    expect((await call("GET", "/api/v1/account", { token: other })).status).toBe(401);
    expect((await signIn("reader@example.com", "a new password")).status).toBe(200);
  });

  it("deletes the account only with the password", async () => {
    const { t, call, signUp } = setup();
    const token = await signUp();
    const remove = (body: unknown) => call("POST", "/api/v1/account/delete", { token, body });
    expect(await codeOf(await remove({ password: "wrong password" }))).toBe("invalid_password");
    expect(t.rows("SELECT * FROM account_deletion_jobs")).toEqual([]);
    const accepted = await remove({ password: PASSWORD });
    expect(accepted.status).toBe(202);
    expect(t.rows("SELECT status FROM account_deletion_jobs")).toEqual([{ status: "pending" }]);
  });

  it("does not expose Better Auth's own account endpoints", async () => {
    const { call, signUp } = setup();
    const token = await signUp();
    for (const path of ["change-email", "change-password", "delete-user", "send-verification-email"]) {
      expect((await call("POST", `/api/auth/${path}`, { token, body: {} })).status).toBe(404);
    }
  });
});
