import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Playwright specs live in e2e/ and run with test:smoke, not vitest.
    include: ["test/**/*.ts"],
  },
});
