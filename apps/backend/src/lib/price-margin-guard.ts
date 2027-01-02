import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";
import type { StaffAccess } from "../modules/staff-rbac/service";
import { minMarginPct } from "./margin-check";
import { belowMinMargin, lowestAllowedPrice } from "./pricing-guard";
import {
  belowMarginMessage,
  MAX_PRICES,
  NEEDS_COST_VIEW,
  TOO_MANY_PRICES,
} from "./price-margin-text";
import type { VariantName } from "./product-import-problems";
import { can } from "./rbac/guard";
import { OWNER_ROLE } from "./rbac/matrix";
import { pricingContext } from "./search/documents";
import { CURRENCY } from "./seed-store";

/**
 * Only the Owner saves a selling price below cost plus the shop's minimum margin, with a reason
 * (issue 2435). One check for every route that writes a selling price; "Put on sale", campaigns
 * and promotions have their own (lib/variant-sale.ts, lib/price-campaign.ts,
 * lib/promotion-margin-guard.ts). Scripts and jobs (the catalogue import) write through workflows,
 * so they never come here.
 *
 * - Only a price that is new or lower than before counts: Medusa's forms send every price back.
 * - No cost price: no check. With a minimum margin of 0, or none set, the limit is the cost price.
 * - Without `cost.view` the answer must not depend on the cost, or the cost could be found by
 *   trying prices: on a product with a cost price, such a role can raise a price, never set a new
 *   or lower one.
 */
export type SellingPrice = {
  amount: number;
  currency_code: string;
  min_quantity?: number | null;
  max_quantity?: number | null;
  rules?: Record<string, unknown>;
};
/** One variant's prices in one place (its own, or one price list), before and after the save. */
export type PriceChange = { variant_id: string; before: SellingPrice[]; after: SellingPrice[] };

/** The body field for the Owner's reason (rbac/route-table.ts: with it, Owner only). */
export const MarginReason = z
  .string()
  // A control character takes up to six places in the activity log, whose entries have a limit.
  .transform((text) => text.replace(/\p{Cc}/gu, " "))
  .pipe(z.string().trim().min(3).max(500));

const inForce = (p: SellingPrice, quantity: number) =>
  (p.min_quantity ?? 1) <= quantity && (p.max_quantity ?? Infinity) >= quantity;
const rulesOf = (p: SellingPrice) =>
  Object.entries(p.rules ?? {}).filter(([, v]) => v !== null && v !== undefined);

/** The prices a customer can get at all, whatever the quantity. */
const open = (prices: SellingPrice[], who: Map<string, string>) =>
  prices
    .map((p) => ({ p, rules: rulesOf(p) }))
    .filter(({ rules }) => rules.every(([k, v]) => who.get(k) === JSON.stringify(v)))
    .map(({ p, rules }) => ({ p, rules: rules.length }));

/** As Medusa chooses: the price with the most rules that fit the customer, then the lowest. */
function charged(prices: ReturnType<typeof open>, quantity: number) {
  const fit = prices.filter(({ p }) => inForce(p, quantity));
  const most = Math.max(...fit.map((f) => f.rules));
  const amounts = fit.filter((f) => f.rules === most).map(({ p }) => p.amount);
  return amounts.length ? Math.min(...amounts) : null;
}

/**
 * The prices some customer would pay, at some quantity, that are new or lower than before. Taking
 * a price away counts too, when it uncovers a lower one ("Price Bangladesh" over "Price BDT").
 * Saving the shop price over the removed price of the shop's own region moves what its customers
 * paid to everyone, so the lower of the two is what it is compared with: 1500 with a region price
 * of 950, saved as 960, is a raise. Not so for another region: its price is not what they paid.
 */
export function newOrLower({ before, after }: PriceChange, shopRegion?: string): number[] {
  const own = (p: SellingPrice) => p.currency_code.toLowerCase() === CURRENCY;
  const [was, now] = [before.filter(own), after.filter(own)];
  const both = [...was, ...now];
  const customers = new Map(
    [[], ...both.map(rulesOf)].map((rules) => {
      const who = new Map(rules.map(([k, v]) => [k, JSON.stringify(v)] as [string, string]));
      return [JSON.stringify([...who].sort()), who];
    }),
  );
  const quantities = new Set([
    1,
    ...both.flatMap((p) => [p.min_quantity ?? 1, (p.max_quantity ?? 0) + 1]),
  ]);
  // The price of the region alone, not a customer group's price in it (issue 2444).
  const has = (prices: SellingPrice[]) =>
    prices.some((p) => p.rules?.region_id === shopRegion && rulesOf(p).length === 1);
  const removed = shopRegion !== undefined && has(was) && !has(now);
  const found = new Set<number>();
  for (const who of customers.values()) {
    const places =
      removed && !who.has("region_id")
        ? [new Map(who).set("region_id", JSON.stringify(shopRegion))]
        : [];
    const [nowOpen, wasOpen] = [open(now, who), [who, ...places].map((w) => open(was, w))];
    for (const quantity of quantities) {
      const amount = charged(nowOpen, quantity);
      if (amount === null) continue;
      const old = wasOpen.map((w) => charged(w, quantity)).filter((a) => a !== null);
      if (!old.length || amount < Math.min(...old)) found.add(amount);
    }
  }
  return [...found];
}

export type MarginRefusal = {
  type: "not_allowed";
  code: "below_margin" | "needs_cost_view";
  message: string;
  /** One variant only, and only with `cost.view`. */
  lowest_allowed_amount?: number;
};

/** In the order of `ids`. */
export async function variantNames(
  container: MedusaContainer,
  ids: string[],
): Promise<VariantName[]> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["id", "title", "sku", "product.title"],
    filters: { id: ids },
  });
  const found = new Map(data.map((v) => [v.id, v]));
  return ids.map((id) => {
    const v = found.get(id);
    return {
      product: v?.product?.title ?? "",
      sku: v?.sku ?? undefined,
      variant: v?.title ?? undefined,
    };
  });
}

/** The names staff know: three products, then how many more. */
export async function namesOf(container: MedusaContainer, ids: string[]): Promise<string> {
  const names = (await variantNames(container, ids.slice(0, 3))).map((v) =>
    [v.product, v.sku && `(${v.sku})`].filter(Boolean).join(" "),
  );
  return names.join(", ") + (ids.length > 3 ? ` and ${ids.length - 3} more` : "");
}

/**
 * Checks the changes. `refusal`: answer 409 with it, save nothing. `approved`: the reason was
 * needed, so it belongs in the audit log. `below`: the variants it was needed for, or of a
 * `below_margin` refusal; empty for `needs_cost_view`, which must not tell them. Call it under the lock the save holds.
 */
export async function checkMargin(
  container: MedusaContainer,
  access: StaffAccess,
  changes: PriceChange[],
  reason?: string | null,
): Promise<{ refusal: MarginRefusal | null; approved: boolean; below: string[] }> {
  const fine = { refusal: null, approved: false, below: [] };
  if (changes.some((c) => c.after.length > MAX_PRICES)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, TOO_MANY_PRICES);
  }
  if (!changes.length) return fine;
  const costs = await container
    .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
    .listVariantCosts(
      { variant_id: [...new Set(changes.map((c) => c.variant_id))] },
      { take: null },
    );
  const costOf = new Map(costs.map((c) => [c.variant_id, Number(c.cost_amount)]));
  // The region the storefront sells in; without one, no region price counts as the shop's.
  const shopRegion = (await pricingContext(container))?.region_id;
  const known = changes
    .filter((c) => (costOf.get(c.variant_id) ?? 0) > 0)
    .map((c) => ({
      id: c.variant_id,
      // More than can be compared (made by a script or in a draft): all prices count as new.
      amounts: newOrLower(c.before.length > MAX_PRICES ? { ...c, before: [] } : c, shopRegion),
    }))
    .filter((c) => c.amounts.length);
  if (!known.length) return fine;
  if (!can(access, "cost.view")) {
    return {
      ...fine,
      refusal: { type: "not_allowed", code: "needs_cost_view", message: NEEDS_COST_VIEW },
    };
  }
  const minimum = await minMarginPct(container);
  const below = [
    ...new Set(
      known
        // A price of 0 gives the product away.
        .filter((c) =>
          c.amounts.some((a) => a <= 0 || belowMinMargin(a, costOf.get(c.id), minimum)),
        )
        .map((c) => c.id),
    ),
  ];
  if (!below.length) return fine;
  if (access.role === OWNER_ROLE && reason) return { ...fine, approved: true, below };
  return {
    refusal: {
      type: "not_allowed",
      code: "below_margin",
      message: belowMarginMessage(await namesOf(container, below)),
      ...(below.length === 1
        ? { lowest_allowed_amount: lowestAllowedPrice(costOf.get(below[0]!)!, minimum) }
        : {}),
    },
    approved: false,
    below,
  };
}
