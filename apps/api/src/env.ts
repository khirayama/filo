export interface Env {
  DB: D1Database;
  JOBS: Queue<JobMessage>;
  API_RATE_LIMITER: RateLimit;
  AUTH_RATE_LIMITER: RateLimit;
  APP_ENV: "development" | "production";
  BETTER_AUTH_SECRET?: string;
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  APP_PUBLIC_URL?: string;
  BETTER_AUTH_TRUSTED_ORIGINS?: string;
  CURSOR_SECRET: string;
  // Legacy alias from earlier deployments. New environments should set
  // CURSOR_SECRET; the API keeps reading this only so existing ones continue
  // to verify their cursors.
  CURSOR_SIGNING_KEY?: string;
  ADMIN_BETTER_AUTH_USER_IDS?: string;
  CORS_ALLOWED_ORIGINS: string;
}

// `manual_recovery` is one user asking to fetch a paused feed again.
export type FetchFeedReason = "initial" | "refresh" | "retry_initial" | "manual_recovery";

export type JobMessage =
  | { jobType: "fetch_feed"; feedId: number; reason: FetchFeedReason; attempt: number }
  | { jobType: "extract_content"; articleId: number }
  | { jobType: "opml_import"; opmlJobId: number; attempt: number }
  | { jobType: "account_deletion"; deletionJobId: number; attempt: number };
