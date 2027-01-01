import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { checkMargin, MarginReason } from "../../../../../lib/price-margin-guard";
import { RESTRICTED_PRICES } from "../../../../../lib/price-margin-text";
import {
  ensureBulkList,
  MAX_TIER_QUANTITY,
  MAX_TIERS,
  quantityPricesEnabled,
  readVariantTiers,
  tierPrices,
  variantBulkLists,
  type Tier,
} from "../../../../../lib/quantity-prices";
import { can, staffAccess } from "../../../../../lib/rbac/guard";
import { CURRENCY } from "../../../../../lib/seed-store";
import { withVariantPriceLock } from "../../../../../lib/variant-price-lock";
import { updateVariantQuantityPricesWorkflow } from "../../../../../workflows/pricing/update-variant-quantity-prices";

/**
 * GET /admin/variants/:id/quantity-prices (`prices.view`, issue 905) → `{quantity_prices:
 * {enabled, amount, tiers: [{min_quantity, amount}], restricted, list, other_lists}}`: the variant's single-unit price
 * and its bulk prices in whole taka. A tier applies from its quantity up to the next tier. `enabled`
 * is the client's `features.quantityPrices`. `restricted`: one of them is for a customer group or a
 * region only (made in Medusa's own page), so they cannot be saved here. `list`: the price list they
 * are in (null before the first save), and `other_lists`: other bulk lists that sell this variant
 * too, each `{title, state: on | off | ended | off_ended, starts_at, ends_at, groups, limited}`
 * (issue 2442); the names of customer groups need `customers.view`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const [enabled, { amount, tiers, restricted }, lists] = await Promise.all([
    quantityPricesEnabled(),
    readVariantTiers(req.scope, id),
    variantBulkLists(req.scope, id, can(staffAccess(req), "customers.view")),
  ]);
  res.json({ quantity_prices: { enabled, amount, tiers, restricted, ...lists } });
}

const restricted = {
  type: "not_allowed",
  code: "restricted_prices",
  message: RESTRICTED_PRICES,
} as const;

export const SetQuantityPricesBody = z
  .object({
    tiers: z
      .array(
        z
          .object({
            min_quantity: z.number().int().min(2).max(MAX_TIER_QUANTITY),
            amount: z.number().int().min(1),
          })
          .strict(),
      )
      .max(MAX_TIERS),
    /** Owner only (rbac/route-table.ts): go below cost plus the minimum margin (issue 2435). */
    below_margin_reason: MarginReason.optional(),
  })
  .strict();

/**
 * POST /admin/variants/:id/quantity-prices {tiers} (`prices.edit`): replaces the variant's bulk
 * prices; an empty list removes them. The cart charges them at once. A new or lower one below cost
 * plus the minimum margin: only the Owner, with `below_margin_reason` (409 `below_margin`
 * otherwise, issue 2435). Never over a price for one customer group or region: 409
 * `restricted_prices`, nothing changed. Audited as `price.bulk.update`. Answers like GET.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SetQuantityPricesBody>>,
  res: MedusaResponse,
) {
  if (!(await quantityPricesEnabled())) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Bulk prices are not switched on for this shop.",
    );
  }
  const variant_id = req.params.id!;
  const { tiers, below_margin_reason } = req.validatedBody;
  const actor = auditActor(req);
  const save = async (price_list_id: string) => {
    const saved = await readVariantTiers(req.scope, variant_id);
    if (saved.restricted) return restricted;
    const withTiers = (rows: Tier[]) => [
      { currency_code: CURRENCY, amount: saved.amount! },
      ...tierPrices([...rows].sort((a, b) => a.min_quantity - b.min_quantity)),
    ];
    const margin = await checkMargin(
      req.scope,
      staffAccess(req),
      // Without a normal price the workflow refuses.
      saved.amount === null
        ? []
        : [{ variant_id, before: withTiers(saved.tiers), after: withTiers(tiers) }],
      below_margin_reason,
    );
    if (margin.refusal) return margin.refusal;
    await updateVariantQuantityPricesWorkflow(req.scope).run({
      input: {
        variant_id,
        price_list_id,
        tiers,
        reason: margin.approved ? below_margin_reason! : null,
        actor,
      },
    });
    return null;
  };
  // Checked and saved under the variant's price lock, as its other price saves, and then the price
  // list's, as Medusa's own price list pages. Always in this order.
  const refusal = await withVariantPriceLock(req.scope, variant_id, async () => {
    const now = await readVariantTiers(req.scope, variant_id); // 404
    if (now.restricted) return restricted;
    const list = await ensureBulkList(req.scope, actor);
    return withVariantPriceLock(req.scope, list, () => save(list));
  });
  if (refusal) {
    res.status(409).json(refusal);
    return;
  }
  return GET(req, res);
}
