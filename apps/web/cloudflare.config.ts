import { defineConfig, triggers } from "cf/config";

// Static files only: a Worker without a script. Replaces the Cloudflare Pages project `filo-web`.
export default defineConfig({
  accountId: "3be94fe02250b737f7a9dcec19a3be39",
  worker: {
    name: "filo-web",
    compatibilityDate: "2026-12-27",
    // The API only accepts requests from the custom domain.
    workersDev: false,
    previewUrls: false,
    // The DNS record still points to the Pages project; this route takes requests before Pages does.
    // Removing the route returns the site to Pages (SPEC/OPERATIONS.md).
    triggers: [triggers.fetch({ pattern: "filoreader.app/*", zone: "filoreader.app" })],
    // Client-side routes are served index.html, as Pages did.
    assets: { notFoundHandling: "single-page-application" },
  },
});
