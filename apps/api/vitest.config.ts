import { defineConfig } from "vitest/config";

// Tests run in Node. Without this file Vitest would load vite.config.mts, whose
// Cloudflare plugin is only for running and building the Worker.
export default defineConfig({});
