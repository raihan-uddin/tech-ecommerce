import type { BuilderSettings, Fix, L10n, Line, LineRole, Swap } from "./builder.ts";

/**
 * What every builder's rules share about products (issue 606): the part as the engine sees it, its
 * price for a quantity, whether it can be sold, and the lines, swaps and fixes made from it.
 * Nothing here knows a builder (CCTV, security): those rules are in their own files.
 */

/** "N sold" (#1439, owner 19 Dec 2026): the window counted, in days before now. */
export const UNITS_SOLD_WINDOW_DAYS = 90;

/** "N sold" is hidden below this many units (never shown for 0). */
export const UNITS_SOLD_MIN = 10;

/** A product variant as the engine sees it. */
export interface Part {
  product_id: string;
  variant_id: string;
  title: string;
  /** Locale-free product path "/{handle}". */
  path: string;
  thumbnail: string | null;
  sku: string | null;
  brand: string | null;
  /** Today's price, whole taka; null = call for price (never offered). */
  price: number | null;
  stock: "in" | "low" | "out";
  /** Units that can be sold now; null = unknown (then only `stock` counts). */
  available: number | null;
  /** Builder attributes by key (`signal`, `channels`, `storage_tb` …). */
  attributes: Record<string, string | number | boolean | string[] | undefined>;
  /** Cost price, whole taka (server only: never in an answer); null/absent = unknown. */
  cost?: number | null;
  /**
   * Units sold in the last `UNITS_SOLD_WINDOW_DAYS` days (#1439); null/absent = unknown. Only
   * shown from `UNITS_SOLD_MIN` up (`Option.units_sold`).
   */
  units_sold?: number | null;
  /**
   * Quantity prices (issue 1510): the unit price the cart charges from `min_quantity` up (Medusa's
   * `min_quantity` tier prices), ascending, each from 2 up. Absent or empty = `price` at any
   * quantity.
   */
  tiers?: { min_quantity: number; amount: number }[] | null;
}

/** The unit price the cart charges for `quantity` of a part (its tier, else `price`). */
export const unitPrice = (p: Part, quantity: number): number =>
  [...(p.tiers ?? [])].reverse().find((t) => quantity >= t.min_quantity)?.amount ?? p.price!;

/** What `quantity` of a part costs at the cart's price for that quantity. */
export const costOf = (p: Part, quantity: number) => unitPrice(p, quantity) * quantity;

export interface EngineContext {
  settings: BuilderSettings;
  /** `features.installation`: the shop installs. */
  installs: boolean;
  /** `pricing.min_margin_pct`: the least margin a package may have, as a share of its price (0 = at cost). */
  min_margin_pct: number;
  /** When prices were read (ISO). */
  now: string;
}

export const num = (p: Part, key: string): number | null => {
  const v = p.attributes[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

export const str = (p: Part, key: string): string | null => {
  const v = p.attributes[key];
  return typeof v === "string" && v ? v : null;
};

export const sellable = (p: Part, quantity: number) =>
  p.price !== null && p.stock !== "out" && (p.available === null || p.available >= quantity);

/**
 * Why `quantity` of a part cannot be sold. Exact counts only when 1–3 are left (spec §3,
 * "Only N left"); otherwise no count is shown.
 */
export const notEnough = (p: Part, quantity: number): L10n =>
  p.stock === "out" || p.available === 0
    ? { en: "Out of stock", bn: "স্টকে নেই" }
    : p.available !== null && p.available >= 1 && p.available <= 3
      ? { en: `Only ${p.available} left`, bn: `মাত্র ${p.available}টি বাকি` }
      : { en: `Not enough in stock for ${quantity}`, bn: `${quantity}টির জন্য যথেষ্ট স্টক নেই` };

/** "X (Only 2 left): replaced by Y." — why the engine swapped a part. */
export const swapReason = (from: Part, quantity: number, to: Part): L10n => {
  const why = notEnough(from, quantity);
  return {
    en: `${from.title} (${why.en}): replaced by ${to.title}.`,
    bn: `${from.title} (${why.bn}): এর বদলে ${to.title}।`,
  };
};

export const t = (en: string, bn: string): L10n => ({ en, bn });

export const taka = (n: number) => `৳${Math.abs(n).toLocaleString("en-US")}`;

export const signed = (n: number) => `${n >= 0 ? "+" : "−"}${taka(n)}`;

export const cheapest = (parts: Part[]) =>
  [...parts].sort((a, b) => a.price! - b.price! || a.title.localeCompare(b.title))[0] ?? null;

export const lineOf = <R extends string = LineRole>(
  part: Part,
  role: R,
  quantity: number,
  auto: boolean,
  reason?: L10n,
): Omit<Line, "role"> & { role: R } => ({
  role,
  product_id: part.product_id,
  variant_id: part.variant_id,
  title: part.title,
  path: part.path,
  thumbnail: part.thumbnail,
  sku: part.sku,
  quantity,
  unit_price: unitPrice(part, quantity),
  total: costOf(part, quantity),
  auto,
  ...(reason ? { reason } : {}),
});

export const swapOf = (role: LineRole, from: Part, to: Part, reason: L10n): Swap => ({
  role,
  from: { variant_id: from.variant_id, title: from.title, price: from.price },
  to: { variant_id: to.variant_id, title: to.title, price: to.price! },
  reason,
});

export const fixTo = (
  part: Part,
  role: LineRole,
  current: number,
  label: L10n,
  quantity = 1,
): Fix => ({
  role,
  variant_id: part.variant_id,
  title: part.title,
  price_difference: costOf(part, quantity) - current,
  label,
  ...(quantity > 1 ? { quantity } : {}),
});
