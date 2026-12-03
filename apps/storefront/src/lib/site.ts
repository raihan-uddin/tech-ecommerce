import type { SiteConfig } from "./site-config.ts";

// Inlined at build time by next.config.ts (env.TN_SITE) from clients/<CLIENT>/client.json.
const raw = process.env.TN_SITE;
if (!raw) throw new Error("TN_SITE is missing: build the storefront with CLIENT=<id>");

export const site: SiteConfig = JSON.parse(raw);

/** Absolute origin of the canonical host, no trailing slash. SITE_URL overrides it (staging, local). */
export function siteUrl(): string {
  return (process.env.SITE_URL || `https://${site.domain}`).replace(/\/$/, "");
}
