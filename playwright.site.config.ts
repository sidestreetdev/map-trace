import { defineConfig, devices } from "@playwright/test";

const SITE_URL = "http://127.0.0.1:4173";

export default defineConfig({
  testDir: "e2e-site",
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], baseURL: SITE_URL, trace: "retain-on-failure" },
  webServer: {
    command: "npx vite preview --config e2e-site/vite.config.ts --configLoader native",
    url: SITE_URL,
  },
});
