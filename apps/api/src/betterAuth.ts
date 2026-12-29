import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { bearer } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/d1";
import type { Env } from "./env";
import { authSchema } from "./auth-schema";
import { userLanguage } from "./lib/languages";
import { resolveBetterAuthTrustedOrigins } from "./lib/origin";
import { emailChangeMail, sendMail } from "./mail";

export function createBetterAuth(env: Env) {
  const db = drizzle(env.DB);
  const trustedOrigins = resolveBetterAuthTrustedOrigins(env);

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.APP_PUBLIC_URL,
    trustedOrigins,
    // The Pages deployment is on a different site from the API.  Its
    // credentialed requests need a cross-site session cookie.  Secure cookies
    // are required for SameSite=None in production; local HTTP stays usable.
    advanced: {
      useSecureCookies: env.APP_ENV === "production",
      ...(env.APP_ENV === "production"
        ? { defaultCookieAttributes: { sameSite: "none" as const, secure: true } }
        : {}),
    },
    database: drizzleAdapter(db, { provider: "sqlite", schema: authSchema }),
    plugins: [bearer()],
    session: { expiresIn: 60 * 60 * 24 * 90, updateAge: 60 * 60 * 24 },
    emailAndPassword: {
      enabled: true,
      // Email ownership is not part of the sign-up flow. Resend is used for
      // password reset and email change messages only.
      requireEmailVerification: false,
      // Someone who resets a password may be locking out whoever knew the old one.
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }) => {
        await env.DB.prepare("DELETE FROM api_tokens WHERE user_id = (SELECT id FROM users WHERE auth_user_id = ?)")
          .bind(user.id)
          .run();
      },
      sendResetPassword: async ({ user, url }) => { await sendMail(env, user.email, "Filo password reset", `${url}\n`); },
    },
    emailVerification: {
      expiresIn: 60 * 60,
      // Only reached through changeEmail; `user.email` is the new address.
      sendVerificationEmail: async ({ user, url }) => {
        await sendMail(env, user.email, ...emailChangeMail(await userLanguage(env.DB, user.id), url));
      },
    },
    // Only reachable through /api/v1/account/email, which asks for the password.
    user: { changeEmail: { enabled: true } },
  });
}
