import { listClients } from "@technova/clients";
import { defineConfig } from "vitest/config";
import {
  loadCmsAdmin,
  loadContent,
  loadMessageOverrides,
  loadPaletteCss,
  loadSite,
} from "./src/lib/site-load.ts";
import { siteForBrowser } from "./src/lib/site-config.ts";

// Same build-time client config as next.config.ts (CLIENT, else the first client folder).
const site = loadSite(process.env.CLIENT ?? listClients()[0]);

export default defineConfig({
  test: {
    env: {
      TN_SITE: JSON.stringify(site),
      TN_SITE_BROWSER: JSON.stringify(siteForBrowser(site)),
      TN_CONTENT: JSON.stringify(loadContent(site.id)),
      TN_MESSAGES: JSON.stringify(loadMessageOverrides(site.id)),
      TN_PALETTES: JSON.stringify(loadPaletteCss(site.id)),
      TN_CMS_ADMIN: JSON.stringify(loadCmsAdmin(site)),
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
