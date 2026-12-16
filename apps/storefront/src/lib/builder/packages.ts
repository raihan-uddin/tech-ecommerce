import type { BuildResult, CctvAnswers } from "@technova/clients/builder";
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
  /** The hub shows the factory / survey card (`surveyOffered`). */
  factoryShown = false,
): string | null {
  if (!tile.package || !builderOn) return categoryPath;
  // No factory card (surveys off): the hub itself, never an anchor that is not there.
  if (tile.package === "factory" && !factoryShown) return routes.builder;
  return packageHref(tile.package);
}

/**
 * The shop's site survey from the priced ready-made packages: offered when free, or paid with a
 * fee. Off, or nothing priced to tell, is not offered (no factory card, no survey promise).
 */
export function surveyOffered(
  priced: readonly (BuildResult | null)[],
): BuildResult["survey"] | null {
  const first = priced.find((r) => r);
  const survey = first?.survey;
  if (survey?.mode === "free") return survey;
  if (survey?.mode === "paid" && survey.fee !== null) return survey;
  // Installation priced over the phone: a paid survey is offered without its fee (never shown).
  if (survey?.mode === "paid" && first?.installation?.mode === "phone") return survey;
  return null;
}

/**
 * The survey button's text for a priced package: which message and its fee, or null when the shop
 * offers none. Free is free; paid shows its fee; paid while installation is priced over the phone
 * has no fee to show, so it just asks (owner, 16 Dec 2026).
 */
export function surveyLabelKey(
  result: Pick<BuildResult, "survey" | "installation"> | null | undefined,
): { key: "surveyFree" | "surveyPaid" | "surveyAsk"; fee: number | null } | null {
  const survey = result?.survey;
  if (!survey) return null;
  if (survey.mode === "free") return { key: "surveyFree", fee: null };
  if (survey.mode === "paid" && survey.fee !== null) return { key: "surveyPaid", fee: survey.fee };
  if (survey.mode === "paid" && result.installation?.mode === "phone")
    return { key: "surveyAsk", fee: null };
  return null;
}
