import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
  // The Worker's `Env` is written by hand in src/env.ts.
  plugins: [cloudflare({ types: { generate: false } })],
  publicDir: false,
  // The Worker answers CORS itself; Vite must not answer preflights for it.
  server: { host: "127.0.0.1", port: 8787, strictPort: true, cors: false },
});
