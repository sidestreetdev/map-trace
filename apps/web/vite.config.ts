import { defineConfig } from "vite";

export default defineConfig({
  // MapLibre alone is about 1 MB minified; splitting it would not cut what the first page load needs.
  build: { chunkSizeWarningLimit: 1500 },
  server: { proxy: { "/api": process.env.API_URL ?? "http://localhost:3000" } },
});
