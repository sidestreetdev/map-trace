import { defineConfig, loadEnv } from "vite";
import { resolveLoginMode } from "./src/login-mode.ts";

export default defineConfig(({ mode }) => ({
  define: { __LOGIN_MODE__: JSON.stringify(resolveLoginMode(loadEnv(mode, import.meta.dirname))) },
  // MapLibre alone is about 1 MB minified; splitting it would not cut what the first page load needs.
  build: { chunkSizeWarningLimit: 1500 },
  server: { proxy: { "/api": process.env.API_URL ?? "http://localhost:3000" } },
}));
