import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { CURRENCY } from "./seed-store";

/** The highest shop price staff can save (a typo guard: ৳10 crore). */
export const MAX_SHOP_PRICE = 100_000_000;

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
 * "Price BDT", "Price Bangladesh" and what customers pay (`readShopPrice`, the same as the Price
 * box) of every variant that has a price in the shop's currency, by variant id (issues 2329,
 * 2385). One query: the link and the price table are read by their price set id, a price's rules
 * by its id. Deleted prices, rules and links do not count.
 */
export async function loadShopPrices(
  container: MedusaContainer,
): Promise<Map<string, ShopPriceRead>> {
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
  return new Map([...byVariant].map(([id, prices]) => [id, readShopPrice(prices)]));
}

// Reading and saving the shop price of one variant (issue 2311): the same rule for the Medusa
// admin Price box, the Price info card and the new admin. Besides "Price BDT" a variant's own
// prices can hold "Price Bangladesh" (the region's price, a `region_id` rule), which customers
// pay when it is set, quantity prices and prices in other currencies.

/** One of a variant's own prices, as a graph query with `VARIANT_PRICE_FIELDS` answers it. */
export type VariantPrice = PriceCandidate & {
  id: string;
  price_rules?: { attribute: string; value: string; operator?: string }[] | null;
};

/** What Medusa's variant update takes per price. */
export type PriceInput = {
  id?: string;
  amount: number;
  currency_code: string;
  min_quantity?: number;
  max_quantity?: number;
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
  "prices.price_rules.operator",
];

/**
 * "Price Bangladesh": the region's price, for one unit. Its only rule: a customer group's price in
 * the region is not what everyone pays (issue 2444).
 */
const isRegionPrice = (p: VariantPrice) =>
  p.currency_code === CURRENCY &&
  !p.price_list_id &&
  p.min_quantity == null &&
  p.max_quantity == null &&
  p.price_rules?.length === 1 &&
  p.price_rules[0]!.attribute === "region_id";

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
 * How many special prices the variant has of its own, besides "Price BDT" and "Price Bangladesh":
 * for a customer group, from a quantity, from an order total. Call for price deletes them too
 * (issue 2450). A price list's prices stay, and a plain price in another currency is not special.
 */
export const countSpecialPrices = (prices: readonly VariantPrice[] | null | undefined): number =>
  (prices ?? []).filter(
    (p) =>
      !p.price_list_id &&
      !isRegionPrice(p) &&
      (!!p.rules_count || p.min_quantity != null || p.max_quantity != null),
  ).length;

/**
 * A price as it is, as Medusa's variant update takes it. Without its rules: Medusa keeps those of a
 * price sent by its id, while rules sent back as plain values lose their operator (issue 2444).
 */
export function asPriceInput(p: VariantPrice): PriceInput {
  return {
    id: p.id,
    amount: Number(p.amount),
    currency_code: p.currency_code,
    ...(p.min_quantity == null ? {} : { min_quantity: Number(p.min_quantity) }),
    ...(p.max_quantity == null ? {} : { max_quantity: Number(p.max_quantity) }),
  };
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
    out.push(asPriceInput(p));
  }
  if (!shopDone) out.push({ amount, currency_code: CURRENCY });
  return out;
}
