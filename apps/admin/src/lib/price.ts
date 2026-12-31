/**
 * Prices on the product screen (issue 2314): what the screen reads and the plain checks it makes
 * before sending. The server decides the rest: which price is the shop's and which one customers
 * pay (`lib/shop-price.ts`, issue 2311), the rights, the card-price rule and the audit log.
 */

/** GET /admin/variants/:id/pricing. Cost, margin and the minimum margin only with `cost.view`. */
export type Pricing = {
  variant_id: string;
  /** What customers pay: the region price when there is one, else the shop price. */
  amount: number | null;
  /** "Price BDT". */
  shop_amount: number | null;
  /** "Price Bangladesh", or null. */
  region_amount: number | null;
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
