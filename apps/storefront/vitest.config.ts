import { listClients, loadClient } from "@technova/clients";
import { defineConfig } from "vitest/config";
import { toSiteConfig } from "./src/lib/site-config.ts";

// Same build-time client config as next.config.ts (CLIENT, else the first client folder).
const site = toSiteConfig(loadClient(process.env.CLIENT ?? listClients()[0]));

export default defineConfig({
  test: {
    env: { TN_SITE: JSON.stringify(site) },
  },
  resolve: {
    // "server-only" throws outside a React Server environment; tests run server code in Node.
    alias: { "server-only": new URL("./test/server-only.ts", import.meta.url).pathname },
  },
});
