import type { HeroVariant, HomeLayout } from "@technova/clients/settings";
import { effectiveShopByNeed } from "@technova/clients/shop-by-need";
import { normalizeBdMobile } from "@technova/ui";
import type { Locale } from "next-intl";
import { fillMarkdown, type Placeholders } from "./content-doc.ts";
import { addressLine, type BusinessSettings } from "./data/settings.ts";

// Pure helpers for the home static sections (T-01 198:173, 198:291, 198:310, 198:369, 198:387;
// issue 883): brand ranking, about-paragraph extraction, WhatsApp link normalisation, showroom
// presence check. No server-only imports so unit tests can run directly.

export const MAX_HOME_BRANDS = 8;
export const HOME_FAQ_LIMIT = 4;

/**
 * What a home layout preset changes (issue 362, Figma 140:2277); every other section is in the
 * same place in all three. A Classic grid (140:2278): icon strip, trust row, then the flash deal.
 * B Editorial (140:3368): large photo category tiles; no trust row, flash deal or promo banners.
 * C Deals-first (140:4610): the flash deal first, then three compact campaign tiles instead of the
 * hero (and the sale bar above the header, in the layout). Hero B brings its own trust row.
 */
export function homeLayoutPlan(layout: HomeLayout, hero: HeroVariant) {
  return {
    flashFirst: layout === "c",
    hero: layout !== "c",
    campaignTiles: layout === "c",
    flashAfterTrust: layout === "a",
    categoryTiles: layout === "b",
    trust: layout === "a" ? hero !== "b" : layout === "c",
    promos: layout !== "b",
  };
}

/**
 * The home "Shop by need" tiles (issue 1271): those saved in admin → Shop by need when the
 * setting holds tiles (an empty list hides the section), else client.json's. An invalid setting
 * is logged and ignored.
 */
export function shopByNeedTiles<T extends object>(setting: unknown, fromClient: readonly T[]) {
  const { tiles, valid } = effectiveShopByNeed(setting, fromClient);
  if (!valid) console.error("shop_by_need setting is invalid: client.json tiles used");
  return tiles;
}

export interface HomeBrand {
  handle: string;
  name: string;
  count: number;
}

/**
 * Active brands that have at least one published product, ranked by product count descending
 * (ties broken alphabetically) and capped at MAX_HOME_BRANDS (8 tiles, Figma 198:291).
 * Only brands with products are included so every /brand/{handle} link resolves to 200.
 */
export function topBrandsForHome(
  brands: readonly { handle: string; name: string }[],
  products: readonly { brand?: { handle?: string | null | undefined } | null | undefined }[],
  limit = MAX_HOME_BRANDS,
): HomeBrand[] {
  const counts = new Map<string, number>();
  for (const p of products) {
    const h = p.brand?.handle;
    if (h) counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  return brands
    .flatMap((b): HomeBrand[] => {
      const count = counts.get(b.handle) ?? 0;
      return count > 0 ? [{ handle: b.handle, name: b.name, count }] : [];
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/**
 * Extract the intro paragraph(s) from a client's About Markdown file (after `# Title` and before
 * the first `##` section), with {{placeholders}} filled from business settings. Plain text only.
 */
export function extractAboutSummary(body: string, values: Placeholders): string[] {
  const filled = fillMarkdown(body, values);
  const lines: string[] = [];
  for (const raw of filled.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("## ")) break;
    if (line.startsWith("# ")) continue;
    lines.push(line);
  }
  return lines
    .join("\n")
    .split(/\n{2,}/)
    .map((p) =>
      p
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\*([^*]+)\*/g, "$1")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
}

/**
 * Normalise a WhatsApp phone number from business settings into a `https://wa.me/<digits>` link,
 * or null when empty / invalid (so the floating button is omitted whenever unset).
 */
export function whatsappHref(raw: string | undefined | null, text?: string | null): string | null {
  if (!raw?.trim()) return null;
  const bd = normalizeBdMobile(raw);
  const digits = raw.replace(/\D/g, "");
  const base = bd
    ? `https://wa.me/88${bd}`
    : digits.length >= 8 && digits.length <= 15
      ? `https://wa.me/${digits}`
      : null;
  if (!base) return null;
  const message = text?.trim();
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

/**
 * The floating button (issue 135): a wa.me link whose text is encoded, or null when no number
 * is configured or there is no message to send. The button is omitted in both cases.
 */
export function whatsappFloatHref(phone: string | null | undefined, text: string): string | null {
  if (!text.trim()) return null;
  return whatsappHref(phone, text);
}

/**
 * Whether the Showroom section renders: only with an address in business settings, since the
 * section invites a visit (a phone or an email alone is not a place to visit).
 */
export function hasShowroomInfo(settings: BusinessSettings | null, locale: Locale): boolean {
  return Boolean(settings && addressLine(settings, locale));
}
