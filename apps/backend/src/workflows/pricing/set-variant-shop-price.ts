import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { pricesToSave, VARIANT_PRICE_FIELDS, type VariantPrice } from "../../lib/shop-price";
import { PRICING_EXTRAS_MODULE } from "../../modules/pricing-extras";
import type PricingExtrasModuleService from "../../modules/pricing-extras/service";
import { syncSearchStep } from "../search/sync-search-step";

// The shop price ("Price BDT") of one variant (issue 2311, `catalogue.edit` + `prices.edit`):
// every other price of the variant stays (lib/shop-price.ts); "Price Bangladesh" goes only when
// asked. Saved with Medusa's own variant update, so `product-variant.updated` brings the price
// history, price alerts, search sync and `catalogueChanged()` as a save in Medusa's price editor
// does. Audited fail-closed as `price.update` with the same before → after as that save.

/** The highest shop price staff can save (a typo guard: ৳10 crore). */
export const MAX_SHOP_PRICE = 100_000_000;

type Input = { variant_id: string; amount: number; remove_region: boolean; actor: AuditActor };

type Row = { id: string; sku: string | null; prices?: VariantPrice[] };

/** The audit's snapshot of a variant's prices, as the core-write audit takes it. */
const snapshot = (v: Row, prices: { amount: number | string; currency_code: string }[]) => ({
  id: v.id,
  sku: v.sku,
  prices: prices.map((p) => ({ amount: Number(p.amount), currency_code: p.currency_code })),
});

const planStep = createStep(
  "plan-variant-shop-price",
  async ({ variant_id, amount, remove_region }: Input, { container }) => {
    if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_SHOP_PRICE) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `The price must be a whole number of taka above 0 and at most ${MAX_SHOP_PRICE}.`,
      );
    }
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product_variant",
      fields: ["id", "sku", ...VARIANT_PRICE_FIELDS],
      filters: { id: variant_id },
    });
    const variant = data[0] as Row | undefined;
    if (!variant) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Variant not found");
    const [info] = await container
      .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
      .listVariantPriceInfos({ variant_id });
    if (info?.call_for_price) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "Call for price is on for this variant. Switch it off first (Price info on the variant), then set the price.",
      );
    }
    const prices = pricesToSave(variant.prices, amount, remove_region);
    return new StepResponse({
      prices,
      before: snapshot(variant, variant.prices ?? []),
      after: snapshot(variant, prices),
    });
  },
);

export const setVariantShopPriceWorkflow = createWorkflow(
  "set-variant-shop-price",
  (input: Input) => {
    const plan = planStep(input);
    // By id: Medusa's undo then puts every price back with its rules if a later step fails.
    updateProductVariantsWorkflow.runAsStep({
      input: transform({ input, plan }, ({ input, plan }) => ({
        product_variants: [{ id: input.variant_id, prices: plan.prices }],
      })),
    });
    recordAuditStep(
      transform({ input, plan }, ({ input, plan }) => ({
        actor: input.actor,
        action: "price.update",
        entity_type: "product_variant",
        entity_id: input.variant_id,
        before: plan.before,
        after: plan.after,
      })),
    );
    syncSearchStep(transform({ input }, ({ input }) => ({ variant_ids: [input.variant_id] })));
    return new WorkflowResponse(plan);
  },
);
