import { strict as assert } from "node:assert";
import { after, before, test } from "node:test";
import { createServer, type ViteDevServer } from "vite";

// messages.ts pulls in the API client, which reads import.meta.env, so it is
// loaded the way Vite loads it.
let server: ViteDevServer;
let messages: typeof import("../src/lib/messages.ts");

before(async () => {
  server = await createServer({ configFile: false, logLevel: "silent", optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false } });
  messages = await server.ssrLoadModule("/src/lib/messages.ts") as typeof messages;
});
after(() => server.close());

test("every API error is translated in every language", () => {
  const codes = [
    "network_error", "unauthorized", "forbidden", "validation_error", "resource_not_found", "conflict", "internal_error", "rate_limited",
    "subscription_already_exists", "subscription_not_found", "tag_already_exists", "tag_not_found", "article_not_found", "invalid_cursor",
    "feed_discovery_failed", "feed_unreachable", "initial_fetch_retry_not_allowed", "opml_import_not_found", "language_detection_failed", "account_deletion_failed",
  ];
  for (const language of messages.SUPPORTED_LANGUAGES) {
    if (language === "ja") continue;
    for (const code of codes) {
      const source = messages.errorMessageForCode(code);
      if (code !== "internal_error") assert.notEqual(source, messages.errorMessageForCode("internal_error"), code);
      assert.notEqual(messages.translate(source, language), source, `${language}: ${code}`);
    }
    for (const code of ["feed_unreachable", "feed_discovery_failed", null]) {
      assert.notEqual(messages.initialFetchErrorMessage(code, language), messages.initialFetchErrorMessage(code), `${language}: initial ${code}`);
    }
  }
});

test("an unknown error code falls back to the generic text", () => {
  assert.equal(messages.errorMessageForCode("something_new"), messages.errorMessageForCode(undefined));
});
