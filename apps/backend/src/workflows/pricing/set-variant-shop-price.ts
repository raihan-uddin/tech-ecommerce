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
import {
  pricesToSave,
  readShopPrice,
  VARIANT_PRICE_FIELDS,
  type VariantPrice,
} from "../../lib/shop-price";
import { markSaved, type SavedMark, undoIfStillAsLeft } from "../../lib/undo-if-unchanged";
import { PRICING_EXTRAS_MODULE } from "../../modules/pricing-extras";
import type PricingExtrasModuleService from "../../modules/pricing-extras/service";
import { syncSearchStep } from "../search/sync-search-step";
import { CARD_MAX_FACTOR } from "./update-variant-price-info";

// The shop price ("Price BDT") of one variant (issue 2311, `catalogue.edit` + `prices.edit`):
// every other price of the variant stays (lib/shop-price.ts); "Price Bangladesh" goes only when
// asked. Saved with Medusa's own variant update, so `product-variant.updated` brings the price
// history, price alerts, search sync and `catalogueChanged()` as a save in Medusa's price editor
// does. Audited fail-closed as `price.update` with the same before → after as that save.
//
// `call_for_price_off` (issue 2350) switches call for price off in the same save: first the
// switch, then the price, then the audit, each undone if a later one fails. One audit entry, its
// before and after also saying `call_for_price`. A new price that customers pay must keep the
// card price (when there is one) within 1–1.5 × it: refused, not cleared, because the card price
// is shown to customers and staff typed it; clearing it unasked would lose it unnoticed.

/** The highest shop price staff can save (a typo guard: ৳10 crore). */
export const MAX_SHOP_PRICE = 100_000_000;

type Input = {
  variant_id: string;
  amount: number;
  remove_region: boolean;
  /** Switch call for price off in the same save (issue 2350); else refused while it is on. */
  call_for_price_off?: boolean;
  actor: AuditActor;
};

/**
 * A new price customers pay (`after`; `before` is the one they pay now) must keep the card price
 * within 1–1.5 × it, as the card price's own save does (update-variant-price-info.ts). Checked
 * only when what customers pay changes, so an unrelated "Price BDT" save is not refused.
 */
export function assertCardFitsNewPrice(card: number | null, before: number | null, after: number) {
  if (card === null || after === before) return;
  if (card >= after && card <= after * CARD_MAX_FACTOR) return;
  throw new MedusaError(
    MedusaError.Types.INVALID_DATA,
    `This price leaves the card price (${card}) outside ${after}–${Math.floor(after * CARD_MAX_FACTOR)} ` +
      `(1 to ${CARD_MAX_FACTOR} × the cash price). Change or remove the card price first, then set this price.`,
  );
}

type Row = { id: string; sku: string | null; prices?: VariantPrice[] };

/** The audit's snapshot of a variant's prices, as the core-write audit takes it. */
const snapshot = (v: Row, prices: { amount: number | string; currency_code: string }[]) => ({
  id: v.id,
  sku: v.sku,
  prices: prices.map((p) => ({ amount: Number(p.amount), currency_code: p.currency_code })),
});

const planStep = createStep(
  "plan-variant-shop-price",
  async ({ variant_id, amount, remove_region, call_for_price_off }: Input, { container }) => {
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
    const switchOff = !!info?.call_for_price;
    if (switchOff && !call_for_price_off) {
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        "Call for price is on for this variant. Switch it off first (Price info on the variant), then set the price.",
      );
    }
    // What customers pay before and after: the region's price when there is one (lib/shop-price).
    const read = readShopPrice(variant.prices);
    const paid = (remove_region ? null : read.region) ?? amount;
    assertCardFitsNewPrice(info?.card_amount ?? null, read.paid, paid);
    const prices = pricesToSave(variant.prices, amount, remove_region);
    return new StepResponse({
      prices,
      switch_off: switchOff,
      before: snapshot(variant, variant.prices ?? []),
      after: snapshot(variant, prices),
    });
  },
);

type Switched = { switched: boolean };
type Undo = SavedMark & {
  variant_id: string;
  actor: string | null;
  previous: { call_for_price: boolean; price_updated_at: Date | null };
};

/**
 * Call for price off, before the price is saved; undone if a later step fails. Answers whether
 * it switched it (somebody may have switched it off since the plan), for the audit entry.
 */
const switchOffStep = createStep(
  "switch-off-call-for-price",
  async ({ variant_id, actor }: { variant_id: string; actor: AuditActor }, { container }) => {
    const pricing = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
    const [current] = await pricing.listVariantPriceInfos({ variant_id });
    if (!current?.call_for_price)
      return new StepResponse<Switched, Undo | null>({ switched: false }, null);
    const saved = await pricing.updateVariantPriceInfos({
      id: current.id,
      call_for_price: false,
      price_updated_at: new Date(),
    });
    const undo: Undo = {
      variant_id,
      actor: actor.user_id,
      previous: { call_for_price: true, price_updated_at: current.price_updated_at },
      ...(await markSaved(container, "variant_price_info", "id", saved.id, saved.updated_at))!,
    };
    return new StepResponse<Switched, Undo | null>({ switched: true }, undo);
  },
  async (undo, { container }) => {
    if (!undo) return;
    // Only while the row is still as this save left it (issue 2043).
    await undoIfStillAsLeft(container, {
      table: "variant_price_info",
      id: undo.id,
      left_at: undo.left_at,
      restore: undo.previous,
      what: `call for price of variant ${undo.variant_id} by ${undo.actor ?? "system"}`,
    });
  },
);

export const setVariantShopPriceWorkflow = createWorkflow(
  "set-variant-shop-price",
  (input: Input) => {
    const plan = planStep(input);
    const switchedOff = when({ plan }, ({ plan }) => plan.switch_off).then(() =>
      switchOffStep(
        transform({ input }, ({ input }) => ({
          variant_id: input.variant_id,
          actor: input.actor,
        })),
      ),
    );
    // By id: Medusa's undo then puts every price back with its rules if a later step fails.
    updateProductVariantsWorkflow.runAsStep({
      input: transform({ input, plan }, ({ input, plan }) => ({
        product_variants: [{ id: input.variant_id, prices: plan.prices }],
      })),
    });
    recordAuditStep(
      transform({ input, plan, switchedOff }, ({ input, plan, switchedOff }) => {
        // `call_for_price` in the entry only when this save switched it off.
        const switched = !!switchedOff?.switched;
        return {
          actor: input.actor,
          action: "price.update",
          entity_type: "product_variant",
          entity_id: input.variant_id,
          before: switched ? { ...plan.before, call_for_price: true } : plan.before,
          after: switched ? { ...plan.after, call_for_price: false } : plan.after,
        };
      }),
    );
    syncSearchStep(transform({ input }, ({ input }) => ({ variant_ids: [input.variant_id] })));
    return new WorkflowResponse(plan);
  },
);
