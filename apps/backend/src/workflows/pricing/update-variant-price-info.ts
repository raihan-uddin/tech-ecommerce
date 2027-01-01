import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { readShopPrice, VARIANT_PRICE_FIELDS, type VariantPrice } from "../../lib/shop-price";
import { markSaved, undoIfStillAsLeft } from "../../lib/undo-if-unchanged";
import { PRICING_EXTRAS_MODULE } from "../../modules/pricing-extras";
import type PricingExtrasModuleService from "../../modules/pricing-extras/service";
import { syncSearchStep } from "../search/sync-search-step";

// Card price and "call for price" of one variant (#301, `prices.edit`). As in the catalogue
// import, a call-for-price variant has no sellable (cash) price: switching it on removes the
// variant's price; switching it off does not invent one (staff enter the cash price in Medusa).
// Audited fail-closed (#294) as `price.update`.

type Input = {
  variant_id: string;
  card_amount: number | null;
  call_for_price: boolean;
  actor: AuditActor;
};

/** The card price may be at most this many times the cash price (#696 review). */
export const CARD_MAX_FACTOR = 1.5;

/**
 * A card price only makes sense next to a cash price, and lies between the cash price and
 * 1.5 × the cash price (a typo guard: 95000 for 9500). `cash` is null when there is none.
 */
export function assertSaneCardAmount(card: number, cash: number | null) {
  if (cash === null) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "A card price needs a cash price. Set the cash price first (call for price has none).",
    );
  }
  if (card < cash || card > cash * CARD_MAX_FACTOR) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `The card price must be between the cash price (${cash}) and ${CARD_MAX_FACTOR} × it ` +
        `(${Math.floor(cash * CARD_MAX_FACTOR)}); got ${card}.`,
    );
  }
}

type Info = { card_amount: number | null; call_for_price: boolean; price_updated_at: Date | null };

const setInfoStep = createStep(
  "update-variant-price-info",
  async ({ variant_id, card_amount, call_for_price, actor }: Input, { container }) => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product_variant",
      fields: ["id", ...VARIANT_PRICE_FIELDS],
      filters: { id: variant_id },
    });
    const variant = data[0] as { prices?: VariantPrice[] } | undefined;
    if (!variant) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Variant not found");
    // The cash price customers pay: the region's price when set (issue 2307, lib/shop-price.ts).
    const amount = readShopPrice(variant.prices).paid;
    if (card_amount !== null) assertSaneCardAmount(card_amount, call_for_price ? null : amount);

    const pricing = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
    const [current] = await pricing.listVariantPriceInfos({ variant_id });
    const previous: Info | null = current
      ? {
          card_amount: current.card_amount,
          call_for_price: current.call_for_price,
          price_updated_at: current.price_updated_at,
        }
      : null;
    const next = { card_amount, call_for_price, price_updated_at: new Date() };
    const saved = current
      ? await pricing.updateVariantPriceInfos({ id: current.id, ...next })
      : await pricing.createVariantPriceInfos({ variant_id, ...next });

    return new StepResponse(
      {
        before: {
          amount,
          card_amount: previous?.card_amount ?? null,
          call_for_price: previous?.call_for_price ?? false,
        },
        after: { amount: call_for_price ? null : amount, card_amount, call_for_price },
        // Call for price removes every own price, not only the one customers pay: a variant
        // with only quantity prices is cleared too.
        clear_prices: call_for_price && (variant.prices?.length ?? 0) > 0,
      },
      {
        variant_id,
        previous,
        actor: actor.user_id,
        ...(await markSaved(container, "variant_price_info", "id", saved.id, saved.updated_at))!,
      },
    );
  },
  async (undo, { container }) => {
    if (!undo) return;
    // Only while the row is still as this save left it (issue 2043).
    await undoIfStillAsLeft(container, {
      table: "variant_price_info",
      id: undo.id,
      left_at: undo.left_at,
      restore: undo.previous,
      what: `the card price and call for price of variant ${undo.variant_id} by ${undo.actor ?? "system"}`,
    });
  },
);

export const updateVariantPriceInfoWorkflow = createWorkflow(
  "update-variant-price-info",
  (input: Input) => {
    const result = setInfoStep(input);
    when({ result }, ({ result }) => result.clear_prices).then(() => {
      // By id, not with a selector: only then Medusa's undo puts every price back with its rules
      // when a later step fails (issue 1989).
      updateProductVariantsWorkflow.runAsStep({
        input: transform({ input }, ({ input }) => ({
          product_variants: [{ id: input.variant_id, prices: [] }],
        })),
      });
    });
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "price.update",
        entity_type: "product_variant",
        entity_id: input.variant_id,
        before: result.before,
        after: result.after,
      })),
    );
    syncSearchStep(transform({ input }, ({ input }) => ({ variant_ids: [input.variant_id] })));
    return new WorkflowResponse(result);
  },
);
