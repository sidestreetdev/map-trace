import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: [
            "packages/geo/src/**/*.test.ts",
            "apps/web/src/**/*.test.ts",
            "apps/api/src/**/*.test.ts",
          ],
        },
      },
      { test: { name: "api", include: ["apps/api/test/**/*.test.ts"], fileParallelism: false } },
    ],
  },
});
