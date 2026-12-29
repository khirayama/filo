import { defineConfig, loadEnv } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";

function validateEnvironment(mode: string, env: Record<string, string>): void {
  const isProduction = mode === "production";
  const apiBaseUrl = env.VITE_API_BASE_URL ?? "";

  if (isProduction) {
    if (!apiBaseUrl.startsWith("https://")) {
      throw new Error("Production web builds require an https VITE_API_BASE_URL.");
    }
    return;
  }

  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(apiBaseUrl)) {
    throw new Error("Development web builds require a localhost VITE_API_BASE_URL.");
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, "");
  validateEnvironment(mode, env);
  return {
    plugins: [react(), cloudflare({ types: { generate: false } })],
    // Auth and extension origins expect this port; fail clearly if occupied.
    server: {
      port: 5173,
      strictPort: true,
      // The licenses of the bundled assets are outside this package.
      fs: { allow: [__dirname, `${__dirname}/../../shared`] },
    },
    // The bundled packages, shown in Settings.
    environments: { client: { build: { license: { fileName: "licenses.json" } } } },
  };
});
