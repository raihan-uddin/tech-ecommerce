import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";
import type { StaffAccess } from "../modules/staff-rbac/service";
import { minMarginPct } from "./margin-check";
import { belowMinMargin, lowestAllowedPrice } from "./pricing-guard";
import { belowMarginMessage, NEEDS_COST_VIEW } from "./price-margin-text";
import { can } from "./rbac/guard";
import { OWNER_ROLE } from "./rbac/matrix";
import { CURRENCY } from "./seed-store";

/**
 * Only the Owner saves a selling price below cost plus the shop's minimum margin, with a reason
 * (issue 2435). One check for every route that writes a selling price; "Put on sale", campaigns
 * and promotions have their own (lib/variant-sale.ts, lib/price-campaign.ts,
 * lib/promotion-margin-guard.ts). Scripts and jobs (the catalogue import) write through workflows,
 * so they never come here.
 *
 * - Only a price that is new or lower than before counts: Medusa's forms send every price back.
 * - No cost price, or a minimum margin of 0: no check.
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
export const MarginReason = z.string().trim().min(3).max(500);

const inForce = (p: SellingPrice, quantity: number) =>
  (p.min_quantity ?? 1) <= quantity && (p.max_quantity ?? Infinity) >= quantity;
const rulesOf = (p: SellingPrice) =>
  Object.entries(p.rules ?? {}).filter(([, v]) => v !== null && v !== undefined);

/** As Medusa chooses: the price with the most rules that fit the customer, then the lowest. */
function charged(prices: SellingPrice[], who: Map<string, string>, quantity: number) {
  const fit = prices.filter(
    (p) => inForce(p, quantity) && rulesOf(p).every(([k, v]) => who.get(k) === JSON.stringify(v)),
  );
  const most = Math.max(...fit.map((p) => rulesOf(p).length));
  const amounts = fit.filter((p) => rulesOf(p).length === most).map((p) => p.amount);
  return amounts.length ? Math.min(...amounts) : null;
}

/**
 * The prices some customer would pay, at some quantity, that are new or lower than before. Taking
 * a price away counts too, when it uncovers a lower one ("Price Bangladesh" over "Price BDT").
 */
export function newOrLower({ before, after }: PriceChange): number[] {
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
  const found = new Set<number>();
  for (const who of customers.values()) {
    for (const quantity of quantities) {
      const amount = charged(now, who, quantity);
      if (amount === null) continue;
      const old = charged(was, who, quantity);
      if (old === null || amount < old) found.add(amount);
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

/** The names staff know: three products, then how many more. */
async function namesOf(container: MedusaContainer, ids: string[]): Promise<string> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["id", "sku", "product.title"],
    filters: { id: ids.slice(0, 3) },
  });
  const names = (data as { sku?: string | null; product?: { title?: string } | null }[]).map((v) =>
    [v.product?.title, v.sku && `(${v.sku})`].filter(Boolean).join(" "),
  );
  return names.join(", ") + (ids.length > 3 ? ` and ${ids.length - 3} more` : "");
}

/**
 * Checks the changes. `refusal`: answer 409 with it, save nothing. `approved`: the reason was
 * needed, so it belongs in the audit log. Call it under the lock the save holds.
 */
export async function checkMargin(
  container: MedusaContainer,
  access: StaffAccess,
  changes: PriceChange[],
  reason?: string | null,
): Promise<{ refusal: MarginRefusal | null; approved: boolean }> {
  const fine = { refusal: null, approved: false };
  const lower = changes
    .map((c) => ({ id: c.variant_id, amounts: newOrLower(c) }))
    .filter((c) => c.amounts.length);
  if (!lower.length) return fine;
  const minimum = await minMarginPct(container);
  if (!minimum) return fine;
  const costs = await container
    .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
    .listVariantCosts({ variant_id: [...new Set(lower.map((c) => c.id))] }, { take: null });
  const costOf = new Map(costs.map((c) => [c.variant_id, Number(c.cost_amount)]));
  const known = lower.filter((c) => (costOf.get(c.id) ?? 0) > 0);
  if (!known.length) return fine;
  if (!can(access, "cost.view")) {
    return {
      refusal: { type: "not_allowed", code: "needs_cost_view", message: NEEDS_COST_VIEW },
      approved: false,
    };
  }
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
  if (access.role === OWNER_ROLE && reason) return { refusal: null, approved: true };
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
  };
}
