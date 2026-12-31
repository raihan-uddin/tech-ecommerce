// The Price box on the product page (issue 2303): reads a variant's prices as Medusa's admin
// gives them, and builds the `prices` Medusa's own variant save takes. The shop's currency is the
// seed's (`CURRENCY` in lib/seed-store.ts); the server checks the right and audits the save.

const CURRENCY = "bdt";

/** One of a variant's own prices, as `GET /admin/products/:id/variants` answers it. */
export type VariantPrice = {
  id: string;
  amount: number;
  currency_code: string;
  min_quantity?: number | null;
  max_quantity?: number | null;
  rules?: Record<string, string> | null;
};

/** What `POST /admin/products/:id/variants/:variant_id` takes per price. */
export type PriceInput = {
  id?: string;
  amount: number;
  currency_code: string;
  min_quantity?: number;
  max_quantity?: number;
  rules?: Record<string, string>;
};

const ruleCount = (p: VariantPrice) => Object.keys(p.rules ?? {}).length;
const plainQuantity = (p: VariantPrice) =>
  (p.min_quantity === null || p.min_quantity === undefined) &&
  (p.max_quantity === null || p.max_quantity === undefined);
const inShopCurrency = (p: VariantPrice) => p.currency_code.toLowerCase() === CURRENCY;

/** "Price BDT" in Medusa's price table: the currency price, no rules. */
const isShopPrice = (p: VariantPrice) =>
  inShopCurrency(p) && ruleCount(p) === 0 && plainQuantity(p);
/** "Price Bangladesh": the region's price, which customers pay when it is set. */
const isRegionPrice = (p: VariantPrice) =>
  inShopCurrency(p) && typeof p.rules?.region_id === "string" && plainQuantity(p);

export type ReadPrices = {
  /** The "Price BDT" amount, or null. */
  shop: number | null;
  /** The "Price Bangladesh" amount, or null. Customers pay this one when it is set. */
  region: number | null;
  /** What customers pay: the region's price when set, else the shop's. */
  paid: number | null;
};

export function readPrices(prices: VariantPrice[] | null | undefined): ReadPrices {
  const list = prices ?? [];
  const shop = list.find(isShopPrice)?.amount ?? null;
  const region = list.find(isRegionPrice)?.amount ?? null;
  return { shop, region, paid: region ?? shop };
}

/** A region price that is set and differs from `amount`: customers would not pay `amount`. */
export const regionConflict = (region: number | null, amount: number | null) =>
  region !== null && region !== amount;

/**
 * The variant's prices after setting "Price BDT" to `amount`. Medusa replaces all of a variant's
 * own prices with the ones sent, so every other price goes back as it is. `removeRegion` leaves
 * out the "Price Bangladesh" price.
 */
export function pricesToSave(
  prices: VariantPrice[] | null | undefined,
  amount: number,
  removeRegion: boolean,
): PriceInput[] {
  const list = prices ?? [];
  const out: PriceInput[] = [];
  let shopDone = false;
  for (const p of list) {
    if (isShopPrice(p) && !shopDone) {
      out.push({ id: p.id, amount, currency_code: p.currency_code });
      shopDone = true;
      continue;
    }
    if (removeRegion && isRegionPrice(p)) continue;
    out.push({
      id: p.id,
      amount: p.amount,
      currency_code: p.currency_code,
      ...(p.min_quantity === null || p.min_quantity === undefined
        ? {}
        : { min_quantity: p.min_quantity }),
      ...(p.max_quantity === null || p.max_quantity === undefined
        ? {}
        : { max_quantity: p.max_quantity }),
      ...(ruleCount(p) ? { rules: { ...p.rules } } : {}),
    });
  }
  if (!shopDone) out.push({ amount, currency_code: CURRENCY });
  return out;
}

/** A card price outside cash … 1.5 × cash after the change (the rule of `assertSaneCardAmount`). */
export const cardOutOfRange = (card: number | null, cash: number) =>
  card !== null && (card < cash || card > cash * 1.5);
