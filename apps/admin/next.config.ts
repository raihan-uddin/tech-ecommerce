import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadClient } from "@technova/clients";
import type { NextConfig } from "next";

// The palette is read here, in Node, and passed in as env. A `new URL()` inside a
// server component is traced by Turbopack as a module and fails the build. No client id
// is written in this file: CLIENT selects the installation at build time.
const theme = loadTheme();

const nextConfig: NextConfig = {
  transpilePackages: ["@technova/ui"],
  poweredByHeader: false,
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  env: {
    TN_ADMIN_PALETTE: theme.palette,
    TN_ADMIN_APPEARANCE: theme.appearance,
    TN_ADMIN_CSS: theme.css,
  },
};

export default nextConfig;

function loadTheme(): { palette: string; appearance: string; css: string } {
  const empty = { palette: "", appearance: "light", css: "" };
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
  return { palette: preset, appearance: client.theme.appearance, css };
}
