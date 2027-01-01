import { defineConfig, devices } from "@playwright/test";

const port = 3101;
const api = "http://127.0.0.1:4011";

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.spec.ts",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://127.0.0.1:${port}`,
    // The browser finds no host but this machine, so a test never reaches a live shop.
    launchOptions: {
      args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"],
    },
  },
  webServer: [
    {
      command: "node e2e/fake-medusa.mjs",
      url: `${api}/health`,
      env: { ...process.env, PORT: "4011" },
      reuseExistingServer: false,
    },
    {
      command: `pnpm exec next start -H 127.0.0.1 -p ${port}`,
      url: `http://127.0.0.1:${port}/login`,
      // As on a server with the CMS switched on (issue 590: the rail's Content (CMS) link).
      env: { ...process.env, MEDUSA_BACKEND_URL: api, COMPOSE_PROFILES: "storefront,cms,admin" },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
