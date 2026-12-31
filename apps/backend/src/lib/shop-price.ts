import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { CURRENCY } from "./seed-store";

/**
 * The shop's cash price of a variant (issue 2312; the shared rule of #2311): the variant's own
 * plain BDT price, "Price BDT" in the Medusa admin. Not a price list's price (flash deals, bulk
 * prices), not a price with rules (the region price "Price Bangladesh"), not a quantity price
 * (min or max quantity). Taking "the first BDT price" can return any of those (#2307).
 */
export type PriceCandidate = {
  amount: number | string;
  currency_code: string;
  price_list_id?: string | null;
  rules_count?: number | null;
  min_quantity?: number | string | null;
  max_quantity?: number | string | null;
};

export function isShopPrice(p: PriceCandidate): boolean {
  return (
    p.currency_code === CURRENCY &&
    !p.price_list_id &&
    !p.rules_count &&
    p.min_quantity == null &&
    p.max_quantity == null
  );
}

/** The cash price among a variant's prices (whole taka), or null. Two of them: the lower. */
export function shopPrice(prices: readonly PriceCandidate[]): number | null {
  const amounts = prices.filter(isShopPrice).map((p) => Number(p.amount));
  return amounts.length ? Math.min(...amounts) : null;
}

/**
 * What customers pay for every variant that has a price, by variant id (issue 2329): the region
 * price ("Price Bangladesh") when set, else "Price BDT" (`readShopPrice().paid`, the same as the
 * Price box). One query: the link and the price table are read by their price set id, a price's
 * rules by its id. Deleted prices, rules and links do not count.
 */
export async function loadPaidPrices(container: MedusaContainer): Promise<Map<string, number>> {
  const { rows } = (await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
    `select link.variant_id, pr.id, pr.amount, pr.currency_code, pr.price_list_id, pr.rules_count,
            pr.min_quantity, pr.max_quantity,
            coalesce(json_agg(json_build_object('attribute', r.attribute, 'value', r.value))
                       filter (where r.id is not null), '[]') as price_rules
       from product_variant_price_set link
       join price pr on pr.price_set_id = link.price_set_id
       left join price_rule r on r.price_id = pr.id and r.deleted_at is null
      where link.deleted_at is null and pr.deleted_at is null
        and pr.currency_code = ? and pr.price_list_id is null
      group by link.variant_id, pr.id`,
    [CURRENCY],
  )) as { rows: (VariantPrice & { variant_id: string })[] };
  const byVariant = new Map<string, VariantPrice[]>();
  for (const r of rows) byVariant.set(r.variant_id, [...(byVariant.get(r.variant_id) ?? []), r]);
  const out = new Map<string, number>();
  for (const [id, prices] of byVariant) {
    const { paid } = readShopPrice(prices);
    if (paid !== null) out.set(id, paid);
  }
  return out;
}

// Reading and saving the shop price of one variant (issue 2311): the same rule for the Medusa
// admin Price box, the Price info card and the new admin. Besides "Price BDT" a variant's own
// prices can hold "Price Bangladesh" (the region's price, a `region_id` rule), which customers
// pay when it is set, quantity prices and prices in other currencies.

/** One of a variant's own prices, as a graph query with `VARIANT_PRICE_FIELDS` answers it. */
export type VariantPrice = PriceCandidate & {
  id: string;
  price_rules?: { attribute: string; value: string }[] | null;
};

/** What Medusa's variant update takes per price. */
export type PriceInput = {
  id?: string;
  amount: number;
  currency_code: string;
  min_quantity?: number;
  max_quantity?: number;
  rules?: Record<string, string>;
};

/** The graph fields `readShopPrice` and `pricesToSave` need, under a variant. */
export const VARIANT_PRICE_FIELDS = [
  "prices.id",
  "prices.amount",
  "prices.currency_code",
  "prices.price_list_id",
  "prices.rules_count",
  "prices.min_quantity",
  "prices.max_quantity",
  "prices.price_rules.attribute",
  "prices.price_rules.value",
];

const rulesOf = (p: VariantPrice): Record<string, string> =>
  Object.fromEntries((p.price_rules ?? []).map((r) => [r.attribute, r.value]));

/** "Price Bangladesh": the region's price, for one unit. */
const isRegionPrice = (p: VariantPrice) =>
  p.currency_code === CURRENCY &&
  !p.price_list_id &&
  p.min_quantity == null &&
  p.max_quantity == null &&
  typeof rulesOf(p).region_id === "string";

export type ShopPriceRead = {
  /** "Price BDT" (`shopPrice`), or null. */
  shop: number | null;
  /** "Price Bangladesh", or null. */
  region: number | null;
  /** What customers pay: the region's price when set, else the shop price. */
  paid: number | null;
};

export function readShopPrice(prices: readonly VariantPrice[] | null | undefined): ShopPriceRead {
  const list = prices ?? [];
  const shop = shopPrice(list);
  const regionPrice = list.find(isRegionPrice);
  const region = regionPrice ? Number(regionPrice.amount) : null;
  return { shop, region, paid: region ?? shop };
}

/**
 * The variant's own prices after setting "Price BDT" to `amount`. Medusa's variant update
 * replaces all of a variant's own prices with the ones sent (price-list prices stay and are never
 * sent), so every other price goes back as it is. A second "Price BDT" is dropped, so the variant
 * is left with one. `removeRegion` leaves out "Price Bangladesh".
 */
export function pricesToSave(
  prices: readonly VariantPrice[] | null | undefined,
  amount: number,
  removeRegion: boolean,
): PriceInput[] {
  const out: PriceInput[] = [];
  let shopDone = false;
  for (const p of prices ?? []) {
    if (p.price_list_id) continue;
    if (isShopPrice(p)) {
      if (!shopDone) out.push({ id: p.id, amount, currency_code: p.currency_code });
      shopDone = true;
      continue;
    }
    if (removeRegion && isRegionPrice(p)) continue;
    const rules = rulesOf(p);
    out.push({
      id: p.id,
      amount: Number(p.amount),
      currency_code: p.currency_code,
      ...(p.min_quantity == null ? {} : { min_quantity: Number(p.min_quantity) }),
      ...(p.max_quantity == null ? {} : { max_quantity: Number(p.max_quantity) }),
      ...(Object.keys(rules).length ? { rules } : {}),
    });
  }
  if (!shopDone) out.push({ amount, currency_code: CURRENCY });
  return out;
}
