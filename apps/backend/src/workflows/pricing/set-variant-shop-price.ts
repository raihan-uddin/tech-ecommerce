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
import { assertSaneCardAmount, CARD_MAX_FACTOR } from "./update-variant-price-info";

// The shop price ("Price BDT") of one variant (issue 2311, `catalogue.edit` + `prices.edit`):
// every other price of the variant stays (lib/shop-price.ts); "Price Bangladesh" goes only when
// asked. Saved with Medusa's own variant update, so `product-variant.updated` brings the price
// history, price alerts, search sync and `catalogueChanged()` as a save in Medusa's price editor
// does. Audited fail-closed as `price.update` with the same before → after as that save.
//
// `call_for_price_off` (issue 2350) switches call for price off in the same save: first the
// price, then the switch, then the audit, each undone in reverse if a later one fails. So while
// call for price is off the variant always has its new price, and nothing that reads in between
// (the price history, issue 2445) finds a campaign's price alone. One audit entry, its before and
// after also saying `call_for_price`. A new price that customers pay must keep the
// card price (when there is one) within 1–1.5 × it: refused, not cleared, because the card price
// is shown to customers and staff typed it; clearing it unasked would lose it unnoticed.
//
// `card_amount` (owner decision, 1 Jan 2027: change both together) sets the card price in the
// same save: a whole taka above 0 checked against the new price customers pay, or null to remove
// it. Written with call for price in one step, after the price; the audit entry then also says
// `card_amount` before → after.

/** The highest shop price staff can save (a typo guard: ৳10 crore). */
export const MAX_SHOP_PRICE = 100_000_000;

type Input = {
  variant_id: string;
  amount: number;
  remove_region: boolean;
  /** Switch call for price off in the same save (issue 2350); else refused while it is on. */
  call_for_price_off?: boolean;
  /** The card price to save with it; null removes it; left out: the current one must still fit. */
  card_amount?: number | null;
  /** The Owner's reason for a price below the minimum margin (issue 2435), when one was needed. */
  reason?: string | null;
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

/**
 * The card check of a save: a card price sent with it must lie between the new price customers
 * pay and 1.5 × it; without one, the current card price must still fit (`assertCardFitsNewPrice`).
 */
export function assertCardForSave(
  sent: number | null | undefined,
  current: number | null,
  before: number | null,
  after: number,
) {
  if (sent === undefined) return assertCardFitsNewPrice(current, before, after);
  if (sent !== null) assertSaneCardAmount(sent, after);
}

/** Refused: call for price is on and this save was not asked to switch it off. */
const callForPriceOn = () =>
  new MedusaError(
    MedusaError.Types.NOT_ALLOWED,
    "Call for price is on for this variant. Switch it off first (Price info on the variant), then set the price.",
  );

type Row = { id: string; sku: string | null; prices?: VariantPrice[] };

/** The audit's snapshot of a variant's prices, as the core-write audit takes it. */
const snapshot = (v: Row, prices: { amount: number | string; currency_code: string }[]) => ({
  id: v.id,
  sku: v.sku,
  prices: prices.map((p) => ({ amount: Number(p.amount), currency_code: p.currency_code })),
});

const planStep = createStep(
  "plan-variant-shop-price",
  async (
    { variant_id, amount, remove_region, call_for_price_off, card_amount }: Input,
    { container },
  ) => {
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
    if (switchOff && !call_for_price_off) throw callForPriceOn();
    // What customers pay before and after: the region's price when there is one (lib/shop-price).
    const read = readShopPrice(variant.prices);
    const paid = (remove_region ? null : read.region) ?? amount;
    assertCardForSave(card_amount, info?.card_amount ?? null, read.paid, paid);
    const prices = pricesToSave(variant.prices, amount, remove_region);
    return new StepResponse({
      prices,
      // The price info row changes: call for price goes off, or a card price was sent.
      write_info: switchOff || card_amount !== undefined,
      before: snapshot(variant, variant.prices ?? []),
      after: snapshot(variant, prices),
    });
  },
);

type InfoInput = {
  variant_id: string;
  card_amount?: number | null;
  call_for_price_off?: boolean;
  actor: AuditActor;
};
/** What the step changed, for the audit entry. */
type InfoDone = {
  switched: boolean;
  card: { before: number | null; after: number | null } | null;
};
type Undo = SavedMark & {
  variant_id: string;
  actor: string | null;
  /** The columns to put back; null: this save created the row, which is deleted. */
  previous: {
    call_for_price: boolean;
    card_amount: number | null;
    price_updated_at: Date | null;
  } | null;
};

/**
 * Call for price off and, when sent, the card price, after the price is saved; undone if a later
 * step fails. Answers what it changed (somebody may have switched call for price off since the
 * plan), for the audit entry.
 */
const priceInfoStep = createStep(
  "set-variant-price-info-with-price",
  async ({ variant_id, card_amount, call_for_price_off, actor }: InfoInput, { container }) => {
    const pricing = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
    const [current] = await pricing.listVariantPriceInfos({ variant_id });
    const switched = !!current?.call_for_price;
    // Switched on since the plan (issue 2377): writing the card price must not switch it off.
    if (switched && !call_for_price_off) throw callForPriceOn();
    const cardSent = card_amount !== undefined;
    if (!switched && !cardSent) {
      return new StepResponse<InfoDone, Undo | null>({ switched: false, card: null }, null);
    }
    const next = {
      call_for_price: false,
      ...(cardSent ? { card_amount } : {}),
      price_updated_at: new Date(),
    };
    const saved = current
      ? await pricing.updateVariantPriceInfos({ id: current.id, ...next })
      : await pricing.createVariantPriceInfos({ variant_id, ...next });
    const undo: Undo = {
      variant_id,
      actor: actor.user_id,
      previous: current
        ? {
            call_for_price: current.call_for_price,
            card_amount: current.card_amount,
            price_updated_at: current.price_updated_at,
          }
        : null,
      ...(await markSaved(container, "variant_price_info", "id", saved.id, saved.updated_at))!,
    };
    const card = cardSent
      ? { before: current?.card_amount ?? null, after: card_amount ?? null }
      : null;
    return new StepResponse<InfoDone, Undo | null>({ switched, card }, undo);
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
    const info = when({ plan }, ({ plan }) => plan.write_info).then(() =>
      priceInfoStep(
        transform({ input }, ({ input }) => ({
          variant_id: input.variant_id,
          ...(input.card_amount === undefined ? {} : { card_amount: input.card_amount }),
          call_for_price_off: !!input.call_for_price_off,
          actor: input.actor,
        })),
      ),
    );
    recordAuditStep(
      transform({ input, plan, info }, ({ input, plan, info }) => {
        // `call_for_price` only when this save switched it off; `card_amount` when it was sent.
        const switched = !!info?.switched;
        const card = info?.card ?? null;
        return {
          actor: input.actor,
          action: "price.update",
          entity_type: "product_variant",
          entity_id: input.variant_id,
          before: {
            ...plan.before,
            ...(switched ? { call_for_price: true } : {}),
            ...(card ? { card_amount: card.before } : {}),
          },
          after: {
            ...plan.after,
            ...(switched ? { call_for_price: false } : {}),
            ...(card ? { card_amount: card.after } : {}),
            ...(input.reason ? { below_margin_reason: input.reason } : {}),
          },
        };
      }),
    );
    syncSearchStep(transform({ input }, ({ input }) => ({ variant_ids: [input.variant_id] })));
    return new WorkflowResponse(plan);
  },
);
