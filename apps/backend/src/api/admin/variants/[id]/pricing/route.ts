import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { can, staffAccess } from "../../../../../lib/rbac/guard";
import { withVariantPriceLock } from "../../../../../lib/variant-price-lock";
import { updateVariantPriceInfoWorkflow } from "../../../../../workflows/pricing/update-variant-price-info";
import {
  countSpecialPrices,
  readShopPrice,
  VARIANT_PRICE_FIELDS,
  type VariantPrice,
} from "../../../../../lib/shop-price";
import { PRICING_EXTRAS_MODULE } from "../../../../../modules/pricing-extras";
import type PricingExtrasModuleService from "../../../../../modules/pricing-extras/service";

/**
 * GET /admin/variants/:id/pricing (`prices.view`, modules-and-apis §1.2): cash price, card price,
 * call for price; cost and margin only with `cost.view` (#285). The response filter strips them
 * again for any role without it. `amount` is what customers pay; `shop_amount` ("Price BDT") and
 * `region_amount` ("Price Bangladesh", null when none) come from the same rule (lib/shop-price.ts,
 * issue 2311): customers pay the region price when there is one. `special_prices` counts the others
 * (lib/shop-price.ts), for the question before call for price deletes them (issue 2450).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const variantId = req.params.id!;
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["id", ...VARIANT_PRICE_FIELDS],
    filters: { id: variantId },
  });
  const variant = data[0] as { id: string; prices?: VariantPrice[] } | undefined;
  if (!variant) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Variant not found");

  const pricing = req.scope.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
  const [info] = await pricing.listVariantPriceInfos({ variant_id: variantId });
  const { shop, region, paid: amount } = readShopPrice(variant.prices);

  const body: Record<string, unknown> = {
    variant_id: variantId,
    amount,
    shop_amount: shop,
    region_amount: region,
    special_prices: countSpecialPrices(variant.prices),
    card_amount: info?.card_amount ?? null,
    call_for_price: info?.call_for_price ?? false,
    price_updated_at: info?.price_updated_at ?? null,
  };
  if (can(staffAccess(req), "cost.view")) {
    const [cost] = await pricing.listVariantCosts({ variant_id: variantId });
    const costAmount = cost ? Number(cost.cost_amount) : null;
    body.cost_amount = costAmount;
    body.margin_pct =
      costAmount !== null && amount
        ? Math.round(((amount - costAmount) / amount) * 1000) / 10
        : null;
    // The shop's minimum margin travels with the cost so the widget can warn before a save
    // (#753). Only roles that already see the cost get it; everyone else gets no guard.
    const guard = (await req.scope
      .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
      .getSetting("pricing")) as { min_margin_pct?: number } | null;
    body.min_margin_pct = guard?.min_margin_pct ?? 0;
  }
  res.json({ pricing: body });
}

export const SetPriceInfoBody = z
  .object({
    card_amount: z.number().int().min(0).nullable(),
    call_for_price: z.boolean(),
  })
  .strict();

/**
 * POST /admin/variants/:id/pricing {card_amount, call_for_price} (`prices.edit`, #301): whole
 * taka card price (display only) and the call-for-price switch. Call for price removes the
 * variant's cash price, as the catalogue import does. Audited. Answers like GET.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SetPriceInfoBody>>,
  res: MedusaResponse,
) {
  const variant_id = req.params.id!;
  // One price save of a variant at a time, with /shop-price (issue 2377).
  await withVariantPriceLock(req.scope, variant_id, () =>
    updateVariantPriceInfoWorkflow(req.scope).run({
      input: { variant_id, ...req.validatedBody, actor: auditActor(req) },
    }),
  );
  return GET(req, res);
}
