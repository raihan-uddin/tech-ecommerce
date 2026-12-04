import { defineConfig, devices } from "@playwright/test";

// End-to-end tests run against a running storefront: E2E_BASE_URL (default http://localhost:3000).
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

const THEME = /theme\.spec\.ts$/;

export default defineConfig({
  testDir: "./tests",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    // Cookie choice already made, so the consent banner (#269) never covers what a journey clicks.
    // consent.spec.ts starts without it.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: new URL(baseURL).origin,
          localStorage: [{ name: "tn_consent", value: "denied" }],
        },
      ],
    },
  },
  projects: [
    {
      name: "desktop",
      testIgnore: THEME,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile",
      testIgnore: THEME,
      use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } },
    },
    // Theme & Layout changes the look of the whole shop, so it runs alone once the rest is done.
    {
      name: "theme",
      testMatch: THEME,
      dependencies: ["desktop", "mobile"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
  ],
});
