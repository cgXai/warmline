import { defineConfig } from "vitest/config";

// 100% everywhere; the entry (src/cli/bin.ts) only wires the real process.
export default defineConfig({
  test: {
    allowOnly: false,
    // Only a hang reaches it: a slow machine must never fail correct code.
    testTimeout: 60_000,
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/cli/bin.ts"],
      reporter: ["text", "json-summary"],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
    },
  },
});
