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
  // `make e2e` and `make e2e-login` each start the app version that their project needs.
  projects: [
    { name: "http", testIgnore: "login/**", use: chromium },
    { name: "login", testMatch: "login/**/*.spec.ts", use: chromium },
  ],
});
