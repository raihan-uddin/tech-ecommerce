import { listClients, loadClient } from "@technova/clients";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { toSiteConfig } from "./src/lib/site-config.ts";

// The client is chosen at build time (CLIENT=<id>). Only the public subset is inlined into the
// app; business details (phone, address) come from admin settings at runtime (issue 367).
// `pnpm typecheck` sets TN_TYPEGEN: route types do not depend on the client, so any one will do.
const id = process.env.CLIENT ?? (process.env.TN_TYPEGEN ? listClients()[0] : undefined);
const site = toSiteConfig(loadClient(id));

const nextConfig: NextConfig = {
  env: { TN_SITE: JSON.stringify(site) },
  transpilePackages: ["@technova/ui"],
  poweredByHeader: false,
  // ADR 0003 / 0006: Cache Components stays off while Payload 3.x does not support it.
  cacheComponents: false,
  turbopack: {
    // Only the active client's theme CSS is bundled (data-theme on <html> = client theme.preset).
    resolveAlias: { "client-theme.css": `@technova/tokens/themes/${site.theme}.css` },
  },
};

export default createNextIntlPlugin("./src/i18n/request.ts")(nextConfig);
