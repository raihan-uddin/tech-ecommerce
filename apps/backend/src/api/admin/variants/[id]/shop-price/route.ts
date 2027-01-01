import type { MedusaContainer } from "@medusajs/framework/types";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  readShopPrice,
  VARIANT_PRICE_FIELDS,
  type VariantPrice,
} from "../../../../../lib/shop-price";
import { withVariantPriceLock } from "../../../../../lib/variant-price-lock";
import { PRICING_EXTRAS_MODULE } from "../../../../../modules/pricing-extras";
import type PricingExtrasModuleService from "../../../../../modules/pricing-extras/service";
import {
  MAX_SHOP_PRICE,
  setVariantShopPriceWorkflow,
} from "../../../../../workflows/pricing/set-variant-shop-price";
import { GET } from "../pricing/route";

export const SetShopPriceBody = z
  .object({
    amount: z.number().max(MAX_SHOP_PRICE),
    remove_region: z.boolean().optional(),
    // Switches call for price off in the same save (issue 2350); only `false` is accepted.
    call_for_price: z.literal(false).optional(),
    // The card price in the same save (owner, 1 Jan 2027); null removes it.
    card_amount: z.number().int().positive().nullable().optional(),
    // The prices the caller's screen showed (GET …/pricing): refused with 409 when they changed
    // meanwhile (issue 2377, QA #2400). Left out: no check (Medusa's admin Price box as before).
    expected: z
      .object({
        shop_amount: z.number().nullable(),
        region_amount: z.number().nullable(),
        card_amount: z.number().nullable(),
        call_for_price: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict();

type Base = NonNullable<z.infer<typeof SetShopPriceBody>["expected"]>;

export const PRICE_CHANGED_MESSAGE =
  "The prices of this variant changed while you were editing. Load them again, check and save again.";

/** The variant's prices as GET …/pricing shows them; null when there is no such variant. */
async function pricesNow(scope: MedusaContainer, variantId: string): Promise<Base | null> {
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["id", ...VARIANT_PRICE_FIELDS],
    filters: { id: variantId },
  });
  const variant = data[0] as { prices?: VariantPrice[] } | undefined;
  if (!variant) return null;
  const [info] = await scope
    .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
    .listVariantPriceInfos({ variant_id: variantId });
  const { shop, region } = readShopPrice(variant.prices);
  return {
    shop_amount: shop,
    region_amount: region,
    card_amount: info?.card_amount ?? null,
    call_for_price: info?.call_for_price ?? false,
  };
}

const sameBase = (a: Base, b: Base) =>
  (Object.keys(a) as (keyof Base)[]).every((k) => a[k] === b[k]);

/**
 * POST /admin/variants/:id/shop-price {amount, remove_region?, call_for_price?, card_amount?}
 * (issue 2311,
 * `catalogue.edit` + `prices.edit`): sets the variant's shop price ("Price BDT") and keeps every
 * other price; `remove_region: true` also removes "Price Bangladesh". Refused while call for price
 * is on, unless `call_for_price: false` switches it off in the same save (issue 2350). Refused
 * when the new price customers pay leaves the card price outside 1–1.5 × it, unless
 * `card_amount` sets a card price that fits (checked against the new price) or removes it (null)
 * in the same save. With `expected` (the prices the caller saw), refused with 409
 * `price_changed` when they changed meanwhile: nothing is written (issue 2377). Audited
 * `price.update`. Answers like GET /admin/variants/:id/pricing.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SetShopPriceBody>>,
  res: MedusaResponse,
) {
  const variant_id = req.params.id!;
  const expected = req.validatedBody.expected;
  // One price save of a variant at a time, with /pricing (issue 2377); the base is compared
  // under the lock, so no other price save of the variant lands between the check and the save.
  const stale = await withVariantPriceLock(req.scope, variant_id, async () => {
    if (expected) {
      const now = await pricesNow(req.scope, variant_id);
      if (now && !sameBase(expected, now)) return true;
    }
    await setVariantShopPriceWorkflow(req.scope).run({
      input: {
        variant_id,
        amount: req.validatedBody.amount,
        remove_region: req.validatedBody.remove_region ?? false,
        call_for_price_off: req.validatedBody.call_for_price === false,
        ...(req.validatedBody.card_amount === undefined
          ? {}
          : { card_amount: req.validatedBody.card_amount }),
        actor: auditActor(req),
      },
    });
    return false;
  });
  if (stale) {
    res
      .status(409)
      .json({ type: "conflict", code: "price_changed", message: PRICE_CHANGED_MESSAGE });
    return;
  }
  return GET(req, res);
}
