import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // The Windows sandbox can remove Vitest's fork-worker temp transform
    // directory while suites are still loading. Threads keep transformed
    // modules in-process and avoid the per-suite temp-file race.
    pool: "threads",
    fileParallelism: false,
  },
});
