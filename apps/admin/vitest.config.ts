import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Playwright specs live in e2e/ and run with test:smoke, not vitest. Component tests
    // (*.test.tsx) ask for jsdom in their first line.
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
  },
});
