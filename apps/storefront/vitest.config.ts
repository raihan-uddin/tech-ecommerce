import { listClients } from "@technova/clients";
import { defineConfig } from "vitest/config";
import {
  loadContent,
  loadMessageOverrides,
  loadPaletteCss,
  loadSite,
} from "./src/lib/site-load.ts";

// Same build-time client config as next.config.ts (CLIENT, else the first client folder).
const site = loadSite(process.env.CLIENT ?? listClients()[0]);

export default defineConfig({
  test: {
    env: {
      TN_SITE: JSON.stringify(site),
      TN_CONTENT: JSON.stringify(loadContent(site.id)),
      TN_MESSAGES: JSON.stringify(loadMessageOverrides(site.id)),
      TN_PALETTES: JSON.stringify(loadPaletteCss(site.id, site.theme)),
    },
  },
  resolve: {
    // "server-only" throws outside a React Server environment; tests run server code in Node.
    alias: {
      "server-only": new URL("./test/server-only.ts", import.meta.url).pathname,
      // tsconfig.json's path for Payload's config (issue 1303).
      "@payload-config": new URL("./src/payload.config.ts", import.meta.url).pathname,
    },
  },
});
