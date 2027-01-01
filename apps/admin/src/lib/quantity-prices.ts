import { belowMinMargin, lowestAllowedPrice } from "@technova/clients/pricing-guard";
import { parseTaka } from "./price.ts";

/**
 * Quantity prices on the product screen (issue 2366): "from 10 pieces, ৳2,750 each". The API
 * (`/admin/variants/:id/quantity-prices`, issue 905) keeps them, checks them again and audits the
 * save; these are the same plain checks, so staff see a mistake next to the row before sending.
 */

export type Tier = { min_quantity: number; amount: number };

/** GET/POST /admin/variants/:id/quantity-prices. `enabled` is the shop's `features.quantityPrices`.
 * `restricted`: one of them is for a customer group or region only, so they are only shown here. */
export type QuantityPrices = {
  enabled: boolean;
  amount: number | null;
  tiers: Tier[];
  restricted?: boolean;
};
export type QuantityPricesAnswer = { quantity_prices: QuantityPrices };

export const quantityPricesPath = (variant: string) =>
  `/admin/variants/${variant}/quantity-prices` as const;

/** As the server: at most four rows, from 2 up to 100,000 pieces (MAX_TIERS, MAX_TIER_QUANTITY). */
export const MAX_TIERS = 4;
export const MAX_QUANTITY = 100_000;

/** One row as typed. */
export type Row = { quantity: string; amount: string };

export const rowsOf = (tiers: readonly Tier[]): Row[] =>
  tiers.map((t) => ({ quantity: String(t.min_quantity), amount: String(t.amount) }));

/** What is wrong with a row, for the messages. */
export type RowProblem = {
  quantity?: "invalid" | "notRising";
  amount?: "invalid" | "notFalling";
};

/**
 * The server's rules (assertSaneTiers): whole pieces from 2, each row from more pieces than the
 * row above; whole taka above 0, each price below the one above it, the first below the price of
 * one piece. `tiers` only when every row is fine.
 */
export function checkRows(
  rows: readonly Row[],
  base: number | null,
): { problems: RowProblem[]; tiers: Tier[] | null } {
  let quantity = 1;
  let amount = base;
  const tiers: Tier[] = [];
  const problems = rows.map((row): RowProblem => {
    const problem: RowProblem = {};
    const q = parseQuantity(row.quantity);
    if (q === null) problem.quantity = "invalid";
    else if (q <= quantity) problem.quantity = "notRising";
    const a = parseTaka(row.amount);
    if (typeof a !== "number" || a < 1) problem.amount = "invalid";
    else if (amount !== null && a >= amount) problem.amount = "notFalling";
    if (q !== null) quantity = Math.max(quantity, q);
    if (typeof a === "number" && a >= 1) amount = amount === null ? a : Math.min(amount, a);
    if (!problem.quantity && !problem.amount) tiers.push({ min_quantity: q!, amount: a as number });
    return problem;
  });
  return { problems, tiers: tiers.length === rows.length ? tiers : null };
}

/** Whole pieces from 2 up to MAX_QUANTITY, or null. */
export function parseQuantity(text: string): number | null {
  const raw = text.trim().replace(/,/g, "");
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 2 && n <= MAX_QUANTITY ? n : null;
}

/** The usual quantity steps; a new row suggests the first above the row before. */
const STEPS = [2, 3, 5, 10, 20, 25, 50, 100, 200, 500, 1000];

/** Quantities worth offering in a row: the next usual steps above the row before it. */
export function suggestQuantities(previous: number | null): number[] {
  const from = previous ?? 1;
  return STEPS.filter((s) => s > from).slice(0, 3);
}

/**
 * Prices worth offering in a row: 2, 5 and 10 % below the price above it, rounded down to whole
 * tens from ৳1,000 up. None that would fall under cost plus the minimum margin (`floor`): the
 * lowest price that keeps it (up to whole tens) is offered instead, while it is below the one above.
 */
export function suggestAmounts(previous: number | null, floor: number | null = null): number[] {
  if (previous === null || previous < 2) return [];
  const out: number[] = [];
  let underFloor = false;
  for (const pct of [2, 5, 10]) {
    const raw = Math.floor((previous * (100 - pct)) / 100);
    const value = previous >= 1000 ? Math.floor(raw / 10) * 10 : raw;
    if (value < 1 || value >= previous) continue;
    if (floor !== null && value < floor) underFloor = true;
    else if (!out.includes(value)) out.push(value);
  }
  if (underFloor && floor !== null) {
    const kept = previous >= 1000 ? Math.ceil(floor / 10) * 10 : floor;
    if (kept < previous && !out.includes(kept)) out.push(kept);
  }
  return out;
}

/** How much less a piece costs than one piece on its own, in taka and percent (1 decimal). */
export function discountOf(
  base: number | null,
  amount: number,
): { taka: number; pct: number } | null {
  if (base === null || base <= 0 || amount >= base) return null;
  return { taka: base - amount, pct: Math.round(((base - amount) / base) * 1000) / 10 };
}

/** Cost and the shop's minimum margin, when the role may see them (`cost.view`). */
export type Guard = { cost: number; pct: number };

export function guardOf(p: { cost_amount?: number | null; min_margin_pct?: number } | undefined) {
  return p && typeof p.cost_amount === "number" && typeof p.min_margin_pct === "number"
    ? ({ cost: p.cost_amount, pct: p.min_margin_pct } satisfies Guard)
    : null;
}

/** The lowest price that keeps the margin, when `amount` is below it; else null. */
export function marginFloor(guard: Guard | null, amount: number | null): number | null {
  if (!guard || amount === null) return null;
  return belowMinMargin(amount, guard.cost, guard.pct)
    ? lowestAllowedPrice(guard.cost, guard.pct)
    : null;
}

/**
 * Whether someone changed the quantity prices since the card showed them. The route has no
 * stale-write check of its own, so a save first reads again and refuses (as 409) when the tiers
 * differ. The price of one piece is left out: a price saved in Basics on this screen moves it, and
 * the server checks the tiers against the price it has.
 */
export const quantityPricesChanged = (shown: readonly Tier[], now: readonly Tier[]) =>
  JSON.stringify(shown) !== JSON.stringify(now);
