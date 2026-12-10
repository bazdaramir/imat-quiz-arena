import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // The Postgres/Redis suites share one test database, so test files run one after another.
    fileParallelism: false,
  },
});
