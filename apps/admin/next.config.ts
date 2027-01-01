import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadClient } from "@technova/clients";
import type { NextConfig } from "next";
import { securityHeaders } from "./src/lib/security-headers.ts";

// The palette is read here, in Node, and passed in as env. A `new URL()` inside a
// server component is traced by Turbopack as a module and fails the build. No client id
// is written in this file: CLIENT selects the installation at build time.
const install = loadInstall();

const nextConfig: NextConfig = {
  transpilePackages: ["@technova/ui", "@technova/permissions"],
  poweredByHeader: false,
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  env: {
    TN_ADMIN_PALETTE: install.palette,
    TN_ADMIN_APPEARANCE: install.appearance,
    TN_ADMIN_CSS: install.css,
    TN_ADMIN_STORE_HOST: install.host,
    TN_ADMIN_MARK: install.mark,
    // The photo hosts in the per-request Content-Security-Policy (src/proxy.ts).
    TN_ADMIN_MEDIA_DOMAINS: install.domains.join(","),
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders(),
      },
    ];
  },
};

export default nextConfig;

function loadInstall(): {
  palette: string;
  appearance: string;
  css: string;
  host: string;
  mark: string;
  domains: string[];
} {
  const empty = { palette: "", appearance: "light", css: "", host: "", mark: "", domains: [] };
  if (process.env.TN_TYPEGEN || !process.env.CLIENT) return empty;
  // A theme that cannot be read stops the build: an admin without its colours must not ship.
  const client = loadClient();
  const preset = client.theme.preset;
  const file = fileURLToPath(
    new URL(`../../packages/tokens/dist/themes/${preset}.css`, import.meta.url),
  );
  if (!/^[a-z0-9-]+$/.test(preset) || !existsSync(file)) {
    throw new Error(
      `The theme "${preset}" has no built CSS. Run: pnpm --filter @technova/tokens build`,
    );
  }
  const css = readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s*\n\s*/g, "");
  return {
    palette: preset,
    appearance: client.theme.appearance,
    css,
    host: shopHost(client.domains[0]),
    mark: shopMark(client.displayName),
    // Product photos come from these (media.<domain>): the panel's img-src (security-headers.ts).
    domains: client.domains,
  };
}

/** A storefront host only. Rejects paths, spaces, and a leading dot. */
function shopHost(raw: string | undefined): string {
  const host = (raw ?? "").trim().toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host)) return "";
  if (host.startsWith(".") || host.endsWith(".") || host.includes("..")) return "";
  return host;
}

function shopMark(name: string): string {
  const char = [...name].find((letter) => /[A-Za-z0-9]/.test(letter));
  return char ? char.toUpperCase() : "";
}
