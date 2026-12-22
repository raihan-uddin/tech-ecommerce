import { defineConfig, devices } from "@playwright/test";

// Medusa admin suite (issue 853): runs against a BUILT backend (`medusa start` from .medusa/server)
// on a seeded throwaway database, never a shared or production one. See e2e/admin/README.md.
const baseURL = process.env.E2E_ADMIN_URL ?? "http://localhost:9000";

export default defineConfig({
  testDir: "./tests",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
    baseURL,
    trace: "retain-on-failure",
    // A production backend only sets its Secure session cookie behind HTTPS; on the server the proxy
    // (Caddy) says so with this header. Chromium keeps Secure cookies on http://localhost.
    extraHTTPHeaders: { "x-forwarded-proto": "https" },
  },
  projects: [
    { name: "sign-in", testMatch: /sign-in\.setup\.ts$/ },
    { name: "admin", dependencies: ["sign-in"] },
  ],
});
