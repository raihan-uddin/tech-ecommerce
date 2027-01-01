/**
 * Prices on the product screen (issue 2314): what the screen reads and the plain checks it makes
 * before sending. The server decides the rest: which price is the shop's and which one customers
 * pay (`lib/shop-price.ts`, issue 2311), the rights, the card-price rule and the audit log.
 */

import { ApiError } from "./api-state.ts";

/** GET /admin/variants/:id/pricing. Cost, margin and the minimum margin only with `cost.view`. */
export type Pricing = {
  variant_id: string;
  /** What customers pay: the region price when there is one, else the shop price. */
  amount: number | null;
  /** "Price BDT". */
  shop_amount: number | null;
  /** "Price Bangladesh", or null. */
  region_amount: number | null;
  /** How many special prices there are besides (a customer group's, from a quantity). */
  special_prices?: number;
  card_amount: number | null;
  call_for_price: boolean;
  price_updated_at: string | null;
  cost_amount?: number | null;
  margin_pct?: number | null;
  min_margin_pct?: number;
};

export type PricingAnswer = { pricing: Pricing };

export const pricingPath = (variant: string) => `/admin/variants/${variant}/pricing` as const;
export const shopPricePath = (variant: string) => `/admin/variants/${variant}/shop-price` as const;
export const costPath = (variant: string) => `/admin/variants/${variant}/cost` as const;

/** The highest shop price the server takes (MAX_SHOP_PRICE, set-variant-shop-price.ts). */
export const MAX_PRICE = 100_000_000;
/** The card price lies between the cash price and this many times it (CARD_MAX_FACTOR). */
export const CARD_MAX_FACTOR = 1.5;

/** What the screen draws as editable; the API refuses what the role may not do either way. */
export type PriceRights = {
  /** `prices.view`: the price tiles at all. */
  view: boolean;
  /** `prices.edit` + `catalogue.edit`: the shop price, and so call for price. */
  shop: boolean;
  /** `prices.edit`: the card price. */
  card: boolean;
  /** `cost.view`: cost, margin and the margin warning. */
  costView: boolean;
  /** `cost.edit`: change the cost. */
  costEdit: boolean;
};

export function priceRights(permissions: Iterable<string>): PriceRights {
  const has = new Set(permissions);
  const view = has.has("prices.view");
  const edit = view && has.has("prices.edit");
  const costView = view && has.has("cost.view");
  return {
    view,
    shop: edit && has.has("catalogue.edit"),
    card: edit,
    costView,
    costEdit: costView && has.has("cost.edit"),
  };
}

/**
 * Whole taka typed by staff: digits, with or without BD grouping commas. `null` for an empty
 * field, `"invalid"` for anything else (a fraction, a sign, letters, above the maximum).
 */
export function parseTaka(text: string): number | null | "invalid" {
  const raw = text.trim();
  if (!raw) return null;
  if (!/^\d[\d,]*$/.test(raw)) return "invalid";
  const value = Number(raw.replace(/,/g, ""));
  return Number.isSafeInteger(value) && value <= MAX_PRICE ? value : "invalid";
}

/** The card price's limits next to a cash price, as the server's check (assertSaneCardAmount). */
export function cardLimits(cash: number): { min: number; max: number } {
  return { min: cash, max: Math.floor(cash * CARD_MAX_FACTOR) };
}

/** A card price the server would refuse: no cash price, or outside the limits. */
export function cardRefused(card: number, cash: number | null): boolean {
  if (cash === null) return true;
  const { min, max } = cardLimits(cash);
  return card < min || card > max;
}

/** A published product whose variant customers cannot buy: no price and no call for price. */
export const noPrice = (published: boolean, p: Pricing): boolean =>
  published && p.amount === null && !p.call_for_price;

/**
 * Whether the prices changed since the screen showed them. The price routes have no stale-write
 * check of their own, so a save first reads again and refuses (as 409) when anything differs.
 */
/**
 * The prices a save was made from, sent as `expected` with a shop price save: the server refuses
 * it with 409 when they changed meanwhile (issue 2377), under the variant's price lock.
 */
export const priceBase = (p: Pricing) => ({
  shop_amount: p.shop_amount,
  region_amount: p.region_amount,
  card_amount: p.card_amount,
  call_for_price: p.call_for_price,
});

export function pricingChanged(shown: Pricing, now: Pricing): boolean {
  const keys = [
    "amount",
    "shop_amount",
    "region_amount",
    "card_amount",
    "call_for_price",
    "price_updated_at",
    "cost_amount",
  ] as const;
  return keys.some((k) => (shown[k] ?? null) !== (now[k] ?? null));
}

/**
 * What customers pay after a shop-price save: the region price stays unless the save removes it
 * (as the server reads it, `lib/shop-price.ts`).
 */
export const paidAfterSave = (region: number | null, removeRegion: boolean, amount: number) =>
  (removeRegion ? null : region) ?? amount;

/**
 * The server refuses a save that changes what customers pay and leaves the card price outside
 * 1–1.5 × it, unless the save brings a card price that fits or removes it (issue 2350,
 * `assertCardForSave`). True when such a save needs a card price with it.
 */
export const cardNeeded = (card: number | null, paidNow: number | null, willPay: number) =>
  card !== null && willPay !== paidNow && cardRefused(card, willPay);

/**
 * A card price to go with a new price customers pay (owner, 1 Jan 2027): the same markup over the
 * price customers pay now, within the limits, in whole taka; without a price now, the card price
 * itself within the limits. Copied from the Medusa admin's Price box (`suggestCard` in
 * apps/backend/src/admin/lib/product-price.ts, PR #2361): this app cannot import backend code.
 */
export function suggestCard(card: number, paidNow: number | null, willPay: number): number {
  const { min, max } = cardLimits(willPay);
  const kept = paidNow ? Math.round((card / paidNow) * willPay) : card;
  return Math.min(max, Math.max(min, kept));
}

/** The card price staff chose with a new price: typed (null: the suggestion), or removed. */
export type CardChoice = { text: string | null; remove: boolean };
export const NO_CARD_CHOICE: CardChoice = { text: null, remove: false };

/**
 * The `card_amount` a save sends with a new price customers pay: left out (undefined) when the
 * card price still fits, null to remove it, the chosen card price, or "invalid" when the typed one
 * is not whole taka within the limits (the save waits until it is).
 */
export function cardForSave(
  pricing: Pick<Pricing, "card_amount" | "amount">,
  willPay: number,
  choice: CardChoice,
): number | null | undefined | "invalid" {
  const card = pricing.card_amount;
  if (card === null || !cardNeeded(card, pricing.amount, willPay)) return undefined;
  if (choice.remove) return null;
  const value =
    choice.text === null ? suggestCard(card, pricing.amount, willPay) : parseTaka(choice.text);
  return typeof value === "number" && !cardRefused(value, willPay) ? value : "invalid";
}

/** Why the server refused a price for the minimum margin (issue 2435); null for anything else. */
export type MarginRefusal = "below_margin" | "needs_cost_view";
export function marginRefusal(error: unknown): MarginRefusal | null {
  const code = error instanceof ApiError ? error.code : null;
  return code === "below_margin" || code === "needs_cost_view" ? code : null;
}

/**
 * Whether the refusal (and the Owner's reason in it) is on the screen: after a refusal, and while a
 * save with the reason runs or when that save failed for another cause, so the reason never
 * vanishes under the person's hands.
 */
export function marginAsked(save: {
  error: unknown;
  isSuccess: boolean;
  variables?: { reason?: string } | undefined;
}): MarginRefusal | null {
  if (save.isSuccess) return null;
  return marginRefusal(save.error) ?? (save.variables?.reason ? "below_margin" : null);
}
