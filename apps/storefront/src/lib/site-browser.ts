import type { siteForBrowser } from "./site-config.ts";

// The few client.json fields browser code needs (issue 1449), inlined at build time by
// next.config.ts (env.TN_SITE_BROWSER). Client components, and modules they import such as
// i18n/routing.ts, read this, never lib/site.ts: that one holds the whole client config
// (showrooms, home lists…), which would then ship in their chunks.
const raw = process.env.TN_SITE_BROWSER;
if (!raw) throw new Error("TN_SITE_BROWSER is missing: build the storefront with CLIENT=<id>");

export const siteBrowser: ReturnType<typeof siteForBrowser> = JSON.parse(raw);
