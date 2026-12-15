import type { CctvAnswers } from "@technova/clients/builder";
import { routes } from "../routes.ts";

// Ready-made CCTV packages (issue 563; P-01 224:6774, spec §5): preset answers the engine turns
// into a package from today's stock and prices, the same for every shop. Shown on the hub and
// the target of the home "Shop by place" tiles that name one (client.json `home.shopByPlace[].package`).
// Staff-defined packages (B15) replace these presets once Builder rules has them.

export type PackageId = "home" | "shop" | "office" | "factory";

export interface ReadyPackage {
  id: Exclude<PackageId, "factory">;
  answers: CctvAnswers;
}

export const READY_PACKAGES: readonly ReadyPackage[] = [
  { id: "home", answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } } },
  { id: "shop", answers: { place: "shop", cameras: { indoor: 3, outdoor: 1 } } },
  { id: "office", answers: { place: "office", cameras: { indoor: 6, outdoor: 2 } } },
];

export const PACKAGE_IDS: readonly PackageId[] = ["home", "shop", "office", "factory"];

export const readyPackage = (id: unknown) => READY_PACKAGES.find((p) => p.id === id) ?? null;

/** The hub card of a package (`#package-home`); factory is the site-survey card. */
export const packageHref = (id: PackageId) => `${routes.builder}#package-${id}`;

/**
 * Where a home "Shop by place" tile links: its ready-made package while the builder is on, else
 * its category (null when that category is not in this catalogue: no tile, never a dead link).
 */
export function placeTileTarget(
  tile: { package?: PackageId | undefined },
  categoryPath: string | null,
  builderOn: boolean,
): string | null {
  if (tile.package && builderOn) return packageHref(tile.package);
  return categoryPath;
}
