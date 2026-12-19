import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultClientsDir, listClients, loadClient, loadPalettes } from "@technova/clients";
import type { LogoManifest, LogoOption } from "@technova/ui";
import bn from "../../messages/bn.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { overrideProblems, type MessageOverrides } from "../i18n/message-checks.ts";
import type { CmsAdminTheme } from "../payload/admin-theme.ts";
import { parseContentDoc, type ContentSet } from "./content-doc.ts";
import { toSiteConfig, type SiteConfig } from "./site-config.ts";

const sharedMessages = { en, bn };

/** clients/<id>/brand: logos and favicon. Copied to public/brand/ by scripts/copy-brand.ts. */
export function brandDir(id: string): string {
  return join(defaultClientsDir, id, "brand");
}

/**
 * Build-time site config for next.config.ts, vitest and scripts (Node only, never in the bundle).
 * `pnpm typecheck` sets TN_TYPEGEN: route types do not depend on the client, so any one will do.
 */
export function loadSite(
  id = process.env.CLIENT ?? (process.env.TN_TYPEGEN ? listClients()[0] : undefined),
): SiteConfig {
  const client = loadClient(id);
  const manifest = readFileSync(join(brandDir(client.id), "logos.json"), "utf8");
  return toSiteConfig(client, JSON.parse(manifest) as LogoManifest);
}

/**
 * The client's colour palettes for Theme & Layout (issue 359): palette id → CSS, from the tokens
 * build (`CLIENT=<id> pnpm --filter @technova/tokens build`), the default one included. Kept on
 * the server; a page inlines exactly one (lib/theme.ts), the root not-found page the default one.
 * The last-resort global-error page links /palette.css instead (app/palette.css/route.ts).
 */
export function loadPaletteCss(id: string): Record<string, string> {
  const dir = fileURLToPath(new URL("../../../../packages/tokens/dist/themes/", import.meta.url));
  return Object.fromEntries(
    loadPalettes(id).map((p) => [p.id, minifyCss(readFileSync(join(dir, `${p.id}.css`), "utf8"))]),
  );
}

function minifyCss(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s*\n\s*/g, "");
}

/**
 * The CMS admin's look (issue 589), for the CMS container: the default palette's Payload theme
 * from the tokens build, the client's name, its header logo (client.json `theme.logo`), the
 * icon-only logo (option D) and the favicon. The admin host serves /cms and /_next only (Caddy),
 * not /brand, so the SVGs travel as data: URLs (the CSP's img-src allows data:).
 */
export function loadCmsAdmin(site: SiteConfig): CmsAdminTheme {
  const css = fileURLToPath(
    new URL(`../../../../packages/tokens/dist/payload-admin/${site.theme}.css`, import.meta.url),
  );
  const svg = (file: string) =>
    `data:image/svg+xml;base64,${readFileSync(join(brandDir(site.id), file)).toString("base64")}`;
  const image = (option: LogoOption) => {
    const { light, dark } = site.logos.options[option]!;
    return { light: svg(light.src), dark: svg(dark.src), width: light.width, height: light.height };
  };
  return {
    name: site.name,
    css: minifyCss(readFileSync(css, "utf8")),
    logo: image(site.logo),
    icon: image("D"),
    favicon: svg(site.logos.favicon),
  };
}

/**
 * The client's info and policy pages, clients/<id>/content/<slug>.<locale>.md (#757). A client
 * without a file for a page has no such page: its links are hidden and the route 404s.
 */
export function loadContent(id: string): ContentSet {
  const dir = join(defaultClientsDir, id, "content");
  const out: ContentSet = {};
  if (!existsSync(dir)) return out;
  for (const file of readdirSync(dir).sort()) {
    const m = /^([a-z0-9-]+)\.([a-z]{2})\.md$/.exec(file);
    if (!m) continue;
    (out[m[1]!] ??= {})[m[2]!] = parseContentDoc(readFileSync(join(dir, file), "utf8"), file);
  }
  return out;
}

/**
 * The client's message overrides, clients/<id>/messages/<locale>.json (issue 1069): sparse files
 * with only the keys the client words differently, merged over the shared catalogue by
 * i18n/message-overrides.ts. No files = {}. A wrong key or a broken placeholder fails the build.
 */
export function loadMessageOverrides(id: string, dir = defaultClientsDir): MessageOverrides {
  const out: MessageOverrides = {};
  for (const locale of Object.keys(sharedMessages)) {
    const file = join(dir, id, "messages", `${locale}.json`);
    if (existsSync(file)) out[locale] = JSON.parse(readFileSync(file, "utf8"));
  }
  const problems = overrideProblems(out, sharedMessages);
  if (problems.length > 0) {
    throw new Error(`Invalid clients/${id}/messages:\n${problems.join("\n")}`);
  }
  return out;
}
