import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["packages/*/src/**/*.test.ts", "apps/web/src/**/*.test.ts", "apps/api/src/**/*.test.ts"],
        },
      },
      { test: { name: "api", include: ["apps/api/test/**/*.test.ts"], fileParallelism: false } },
      // One database for all files, so the files cannot run at the same time.
      { test: { name: "rules", include: ["packages/firestore/test/**/*.test.ts"], fileParallelism: false } },
      { test: { name: "store", include: ["apps/web/test/**/*.test.ts"], fileParallelism: false } },
    ],
  },
});
