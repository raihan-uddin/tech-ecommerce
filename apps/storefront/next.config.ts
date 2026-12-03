import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { loadSite } from "./src/lib/site-load.ts";

// The client is chosen at build time (CLIENT=<id>). Only the public subset is inlined into the
// app; business details (phone, address) come from admin settings at runtime (issue 367).
const site = loadSite();

const nextConfig: NextConfig = {
  env: { TN_SITE: JSON.stringify(site) },
  transpilePackages: ["@technova/ui"],
  poweredByHeader: false,
  // infra/ Docker image: a self-contained server traced from the monorepo root.
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  images: {
    // Product photos are served from the client's own domains (e.g. media.<domain> on R2), so the
    // same image works on staging and production; no other host can use the optimiser.
    remotePatterns: site.domains.flatMap((d) => [
      { protocol: "https" as const, hostname: d },
      { protocol: "https" as const, hostname: `**.${d}` },
    ]),
  },
  // ADR 0003 / 0006: Cache Components stays off while Payload 3.x does not support it.
  cacheComponents: false,
  turbopack: {
    // Only the active client's theme CSS is bundled (data-theme on <html> = client theme.preset).
    resolveAlias: { "client-theme.css": `@technova/tokens/themes/${site.theme}.css` },
  },
};

export default createNextIntlPlugin("./src/i18n/request.ts")(nextConfig);
