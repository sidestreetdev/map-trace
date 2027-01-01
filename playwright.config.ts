import { defineConfig, devices } from "@playwright/test";

const chromium = { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } };

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  // Every spec uses the one app database. Tests such as "select all" look at every trace, so a trace made by a spec
  // in another worker can break them.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:8080",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  // The make targets start the app version that their project needs.
  projects: [
    { name: "http", testIgnore: ["login/**", "move/**"], use: chromium },
    { name: "login", testMatch: "login/**/*.spec.ts", use: chromium },
    // `make e2e-move` runs these two, one after the other.
    { name: "move-export", testMatch: "move/export.spec.ts", use: chromium },
    { name: "move-import", testMatch: "move/import.spec.ts", use: chromium },
  ],
});
