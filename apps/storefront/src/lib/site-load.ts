import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultClientsDir, listClients, loadClient } from "@technova/clients";
import type { LogoManifest } from "@technova/ui";
import { toSiteConfig, type SiteConfig } from "./site-config.ts";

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
