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
 * The cash price of every variant that has one, by variant id, in one query (the link and the
 * price table are read by their price set id). Deleted prices and links do not count.
 */
export async function loadShopPrices(container: MedusaContainer): Promise<Map<string, number>> {
  const { rows } = (await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
    `select link.variant_id, pr.amount, pr.currency_code, pr.price_list_id, pr.rules_count,
            pr.min_quantity, pr.max_quantity
       from product_variant_price_set link
       join price pr on pr.price_set_id = link.price_set_id
      where link.deleted_at is null and pr.deleted_at is null
        and pr.currency_code = ? and pr.price_list_id is null`,
    [CURRENCY],
  )) as { rows: (PriceCandidate & { variant_id: string })[] };
  const byVariant = new Map<string, PriceCandidate[]>();
  for (const r of rows) byVariant.set(r.variant_id, [...(byVariant.get(r.variant_id) ?? []), r]);
  const out = new Map<string, number>();
  for (const [id, prices] of byVariant) {
    const amount = shopPrice(prices);
    if (amount !== null) out.set(id, amount);
  }
  return out;
}
