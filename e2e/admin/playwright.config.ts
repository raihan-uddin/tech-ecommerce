import { defineConfig, devices } from "@playwright/test";

// Medusa admin suite (issue 853): runs against a BUILT backend (`medusa start` from .medusa/server)
// on a seeded throwaway database, never a shared or production one. See e2e/admin/README.md.
import { ADMIN_URL as baseURL } from "./api.ts";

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
    // No trace: it would hold the staff password and session cookies (failure artifacts of a
    // public repository).
    { name: "sign-in", testMatch: /sign-in\.setup\.ts$/, use: { trace: "off" } },
    { name: "admin", dependencies: ["sign-in"], testIgnore: /changes\// },
    // Cases that change the shop (theme, stock, orders) run after the read-only ones.
    { name: "changes", dependencies: ["admin"], testMatch: /changes\/.*\.spec\.ts$/ },
  ],
});
