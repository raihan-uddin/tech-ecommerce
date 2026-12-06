import type { Locale } from "next-intl";
import { CATEGORY_FAQ_CAP } from "@technova/clients/content-rules";

/**
 * Below the category grid (Figma 198:2081 and 198:2109). The `category_content` module
 * (`bottom_text`, `faqs`) and Payload are post-launch, so this reads the same shape from
 * category metadata when the client has written it. A missing language stays missing: never
 * the other language's text. Callers render the strings as text, not HTML.
 *
 * The price table (198:2085) is not copy. `categoryPriceRows` builds it from the category's
 * products. There is no "updated" date and no popularity rank in the catalogue, so the rows
 * are the cheapest priced products and the heading does not name a month.
 */

/** How many FAQ rows a category page will show (shared with the admin route that saves them). */
export { CATEGORY_FAQ_CAP };
/** The frame is named "top 10". Cheapest priced products, since nothing records popularity. */
export const CATEGORY_PRICE_ROWS = 10;

/** One `{en, bn}` string. A non-object, or a non-string for `locale`, is empty. */
export function localeText(value: unknown, locale: Locale): string {
  if (!value || typeof value !== "object") return "";
  const text = (value as Record<string, unknown>)[locale];
  return typeof text === "string" ? text.trim() : "";
}

/**
 * The SEO block under the grid. Both the heading and the body must be written for `locale`,
 * or the block is absent (it does not repeat the header intro).
 */
export function categoryBottom(
  metadata: Record<string, unknown> | null | undefined,
  locale: Locale,
): { heading: string; body: string } | null {
  const heading = localeText(metadata?.bottom_heading, locale);
  const body = localeText(metadata?.bottom_text, locale);
  if (!heading || !body) return null;
  return { heading, body };
}

/** FAQ rows that have both a question and an answer in `locale`. Incomplete rows are skipped. */
export function categoryFaqs(
  metadata: Record<string, unknown> | null | undefined,
  locale: Locale,
): { question: string; answer: string }[] {
  const raw = metadata?.faqs;
  if (!Array.isArray(raw)) return [];
  const out: { question: string; answer: string }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const question = localeText(row.q, locale);
    const answer = localeText(row.a, locale);
    if (!question || !answer) continue;
    out.push({ question, answer });
    if (out.length >= CATEGORY_FAQ_CAP) break;
  }
  return out;
}

export interface PriceRowInput {
  title: string;
  /** Locale-free product path. Only a same-origin path (`/…`, not `//…`) can be a row. */
  path: string;
  /** null = call for price: left out of a price table. */
  price: number | null;
  /** Sold by the metre: the price is per metre, so the row shows the unit. */
  perMetre?: boolean;
}

export interface PriceRow {
  title: string;
  path: string;
  price: number;
  perMetre: boolean;
}

/**
 * Up to `limit` priced products, cheapest first. The same path keeps the lower price.
 * A title that is empty, or a path that is not same-origin, is not a row.
 */
export function categoryPriceRows(
  products: readonly PriceRowInput[],
  limit = CATEGORY_PRICE_ROWS,
): PriceRow[] {
  const byPath = new Map<string, PriceRow>();
  for (const product of products) {
    const title = product.title.trim();
    const { price, path } = product;
    const perMetre = product.perMetre === true;
    if (!title || typeof price !== "number" || !Number.isFinite(price) || price < 0) continue;
    if (!path.startsWith("/") || path.startsWith("//")) continue;
    const existing = byPath.get(path);
    if (!existing || price < existing.price) byPath.set(path, { title, path, price, perMetre });
  }
  return [...byPath.values()]
    .sort(
      (a, b) => a.price - b.price || a.title.localeCompare(b.title, "en", { sensitivity: "base" }),
    )
    .slice(0, limit);
}
