import { normalizeBdMobile } from "@technova/ui";
import type { Locale } from "next-intl";
import { fillMarkdown, type Placeholders } from "./content-doc.ts";
import { addressLine, type BusinessSettings } from "./data/settings.ts";

// Pure helpers for the home static sections (T-01 198:173, 198:291, 198:310, 198:369, 198:387;
// issue 883): brand ranking, about-paragraph extraction, WhatsApp link normalisation, showroom
// presence check. No server-only imports so unit tests can run directly.

export const MAX_HOME_BRANDS = 8;
export const HOME_FAQ_LIMIT = 4;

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
export function whatsappHref(raw: string | undefined | null): string | null {
  if (!raw?.trim()) return null;
  const bd = normalizeBdMobile(raw);
  if (bd) return `https://wa.me/88${bd}`;
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 ? `https://wa.me/${digits}` : null;
}

/** Whether business settings hold enough real showroom info to render the Showroom section. */
export function hasShowroomInfo(settings: BusinessSettings | null, locale: Locale): boolean {
  if (!settings) return false;
  return Boolean(
    addressLine(settings, locale) ||
    settings.opening_hours?.length ||
    settings.hotline ||
    settings.phones?.length ||
    settings.emails?.sales ||
    settings.emails?.support ||
    settings.emails?.info ||
    whatsappHref(settings.whatsapp),
  );
}
