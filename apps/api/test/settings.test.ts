import { describe, expect, it } from "vitest";
import { createClient, createUser } from "./support/app";
import { createTestD1 } from "./support/d1";

interface SettingsResponse {
  data: {
    theme: string;
    language: string;
    openInBrowserByDefault: boolean;
    markReadOnOpen: boolean;
  };
}

function setup() {
  const t = createTestD1();
  const user = createUser(t, "settings");
  return { request: createClient(t, user) };
}

describe("settings", () => {
  it("defaults markReadOnOpen to on for a new user", async () => {
    const { request } = setup();
    const response = await request<SettingsResponse>("GET", "/settings");
    expect(response.status).toBe(200);
    expect(response.body.data.markReadOnOpen).toBe(true);
  });

  it("persists a markReadOnOpen change", async () => {
    const { request } = setup();
    const updated = await request<SettingsResponse>("PATCH", "/settings", { markReadOnOpen: false });
    expect(updated.status).toBe(200);
    expect(updated.body.data.markReadOnOpen).toBe(false);

    const reread = await request<SettingsResponse>("GET", "/settings");
    expect(reread.body.data.markReadOnOpen).toBe(false);
  });

  it("rejects a non-boolean markReadOnOpen", async () => {
    const { request } = setup();
    const response = await request("PATCH", "/settings", { markReadOnOpen: "yes" });
    expect(response.status).toBe(400);
  });

  it("returns the setting in the bootstrap payload", async () => {
    const { request } = setup();
    await request("PATCH", "/settings", { markReadOnOpen: false });

    const response = await request<{ data: { settings: { markReadOnOpen: boolean } } }>("GET", "/bootstrap");
    expect(response.status).toBe(200);
    expect(response.body.data.settings.markReadOnOpen).toBe(false);
  });
});
