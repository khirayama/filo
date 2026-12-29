import { bindings, defineConfig, triggers } from "cf/config";

const rateLimit = (namespace: string, limit: number) =>
  bindings.rateLimit({ namespace, simple: { limit, period: 60 } });

const shared = {
  compatibilityDate: "2026-05-01",
  compatibilityFlags: ["nodejs_compat"],
  entrypoint: "src/index.ts",
  observability: { enabled: true },
  triggers: [
    // Hourly cron refreshes due feeds, retries deletion jobs, recovers extraction jobs, and cleans retention data.
    triggers.scheduled({ schedule: "0 * * * *" }),
    triggers.queue({ name: "filo-jobs", maxBatchSize: 5, maxRetries: 5, maxBatchTimeout: 5 }),
  ],
};

// `production` is chosen only by `--mode production` (and by `cf build` / `cf deploy`,
// whose default mode it is). Everything else gets the local setup.
export default defineConfig(({ mode }) => ({
  accountId: "3be94fe02250b737f7a9dcec19a3be39",
  worker: mode === "production" ? production : development,
}));

const development = {
  ...shared,
  name: "filo-api-dev",
  env: {
    DB: bindings.d1({ name: "filo-db", id: "00000000-0000-4000-8000-000000000000" }),
    JOBS: bindings.queue({ name: "filo-jobs" }),
    API_RATE_LIMITER: rateLimit("31092302", 120),
    AUTH_RATE_LIMITER: rateLimit("31092305", 30),
    APP_ENV: bindings.text("development"),
    CORS_ALLOWED_ORIGINS: bindings.text("http://localhost:5173,http://127.0.0.1:5173"),
    BETTER_AUTH_TRUSTED_ORIGINS: bindings.text("http://localhost:5173,http://127.0.0.1:5173"),
    // Read from .dev.vars. Only names declared here are passed to the Worker, and
    // .dev.vars cannot override the text values above.
    ADMIN_BETTER_AUTH_USER_IDS: bindings.secret(),
    BETTER_AUTH_SECRET: bindings.secret(),
    RESEND_API_KEY: bindings.secret(),
    MAIL_FROM: bindings.secret(),
    APP_PUBLIC_URL: bindings.secret(),
  },
};

const production = {
  ...shared,
  name: "filo-api",
  domains: ["api.filoreader.app"],
  env: {
    DB: bindings.d1({ name: "filo-db", id: "aaaafd9b-e476-4162-9ffe-e9e4f0aa6ab7" }),
    JOBS: bindings.queue({ name: "filo-jobs" }),
    API_RATE_LIMITER: rateLimit("31092303", 120),
    AUTH_RATE_LIMITER: rateLimit("31092306", 30),
    APP_ENV: bindings.text("production"),
    ADMIN_BETTER_AUTH_USER_IDS: bindings.text(""),
    CORS_ALLOWED_ORIGINS: bindings.text("https://filoreader.app,https://filo-web.pages.dev"),
    APP_PUBLIC_URL: bindings.text("https://api.filoreader.app"),
    BETTER_AUTH_TRUSTED_ORIGINS: bindings.text("https://filoreader.app,https://filo-web.pages.dev"),
    MAIL_FROM: bindings.text("Filo <noreply@filoreader.app>"),
    // `cf deploy` keeps secrets but removes plain-text variables that exist only in the
    // dashboard. Declaring these makes a deploy fail unless they are stored as secrets.
    BETTER_AUTH_SECRET: bindings.secret(),
    RESEND_API_KEY: bindings.secret(),
  },
};
