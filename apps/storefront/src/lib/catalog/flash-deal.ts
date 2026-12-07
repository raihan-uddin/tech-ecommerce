import { inStockFirst, toCardProduct, type CardProduct, type ProductRecord } from "./products.ts";

// Flash deal (issue 1073): pure rules, no server-only imports, so unit tests run directly.
// The backend (GET /store/flash-deals) says which sale price list is the live deal, its end, and
// per product the deal quantity staff entered and the units ordered since the start.

export interface FlashDealRecord {
  /** The price list's id. */
  id: string;
  starts_at: string;
  ends_at: string;
  products: {
    id: string;
    quantity: number | null;
    claimed: number | null;
    /** Its quantity was reached: the deal price stopped, so it has no card. */
    sold_out?: boolean;
  }[];
}

export interface ClaimedSummary {
  /** Whole percent of the deal quantity that is ordered; 100 only when all of it is. */
  percent: number;
  left: number;
}

export interface FlashDeal {
  endsAt: string;
  products: CardProduct[];
  /** null = staff entered no quantity for any product shown: no bar. */
  claimed: ClaimedSummary | null;
}

/**
 * One bar for the whole deal (T-01 198:163): the quantities and claimed units of the products
 * that have a quantity, added up. A product without a quantity adds nothing. No quantity at all:
 * null, and nothing is shown. Numbers are never estimated.
 */
export function claimedSummary(
  rows: readonly { quantity: number | null; claimed: number | null }[],
): ClaimedSummary | null {
  let quantity = 0;
  let claimed = 0;
  for (const r of rows) {
    if (typeof r.quantity !== "number" || r.quantity <= 0 || typeof r.claimed !== "number")
      continue;
    quantity += r.quantity;
    claimed += Math.min(Math.max(0, r.claimed), r.quantity);
  }
  if (!quantity) return null;
  return { percent: Math.floor((claimed / quantity) * 100), left: quantity - claimed };
}

const saving = (p: CardProduct) =>
  p.price !== null && p.compareAt ? 1 - p.price / p.compareAt : 0;

/**
 * What the storefront shows of the deal at `now`, or null: nothing after the end, and nothing
 * when no product qualifies ("no deal, no section"). A product qualifies only while the price the
 * shopper would pay comes from the deal's own price list, so the card never shows a deal the cart
 * would not give: a product whose deal quantity is used up has lost its deal price, so it leaves
 * the row by the same rule. In stock first, then the biggest saving.
 */
export function buildFlashDeal(
  record: FlashDealRecord | null | undefined,
  products: readonly ProductRecord[],
  now: Date,
): FlashDeal | null {
  if (!record || !(new Date(record.ends_at).getTime() > now.getTime())) return null;
  const fromDeal = products.filter((p) =>
    (p.variants ?? []).some(
      (v) => v.calculated_price?.calculated_price?.price_list_id === record.id,
    ),
  );
  const cards = fromDeal.map(toCardProduct).filter((c) => c.price !== null);
  if (!cards.length) return null;
  const shown = new Set(cards.map((c) => c.id));
  return {
    endsAt: record.ends_at,
    products: inStockFirst([...cards].sort((a, b) => saving(b) - saving(a))),
    // A sold-out product has no card but stays in the bar: its units were claimed in this deal.
    claimed: claimedSummary(record.products.filter((r) => shown.has(r.id) || r.sold_out)),
  };
}

export interface TimeLeft {
  hours: number;
  minutes: number;
  seconds: number;
}

/** Whole hours (not capped at 24), minutes and seconds until `endsAt`; null once it is reached. */
export function timeLeft(endsAt: number, now: number): TimeLeft | null {
  const total = Math.floor((endsAt - now) / 1000);
  if (!(total > 0)) return null;
  return {
    hours: Math.floor(total / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

export const twoDigits = (n: number) => String(n).padStart(2, "0");

/**
 * The end of the deal as a shopper in Bangladesh reads it ("10 December, 11:59 pm"), with Latin
 * digits on both locales. For screen readers and the `title`: the ticking digits are hidden from
 * them.
 */
export function formatDealEnd(endsAt: string, locale: "en" | "bn"): string {
  return new Intl.DateTimeFormat(locale === "bn" ? "bn-BD-u-nu-latn" : "en-GB", {
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Dhaka",
  }).format(new Date(endsAt));
}
