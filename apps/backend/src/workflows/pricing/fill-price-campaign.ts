import { Modules } from "@medusajs/framework/utils";
import { batchPriceListPricesWorkflow } from "@medusajs/medusa/core-flows";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAudits, type AuditActor, type AuditInput } from "../../lib/audit/record";
import { SOLD_OUT_KEY, type StoredPrice } from "../../lib/flash-deal";
import { CAMPAIGN_KEY, type CampaignScope } from "../../lib/price-campaign";
import { CURRENCY } from "../../lib/seed-store";

// Fills a sale price list from a campaign (issue 2391, `prices.edit` + `cost.view`): the list's prices become the
// planned ones (lib/price-campaign.ts) and its metadata keeps the scope. Audited fail-closed as
// `price_list.campaign.update` (and its prices, `price_list.campaign.prices`): a failed audit write
// puts the old prices and metadata back.

type Input = {
  price_list_id: string;
  campaign: CampaignScope & { include_below_margin: boolean };
  /** The Owner's reason for including products below the margin, else null. */
  reason: string | null;
  create: { variant_id: string; amount: number }[];
  /** The list's prices now: all replaced. */
  delete: string[];
  /** The list's campaign metadata now, for the undo and the audit entry. */
  before: unknown;
  /** The new kept prices of sold-out flash products (lib/flash-deal.ts), or null: unchanged. */
  sold_out: Record<string, StoredPrice[]> | null;
  sold_out_before: Record<string, StoredPrice[]> | null;
  counts: { products: number; variants: number; skipped: Record<string, number> };
  /** The list's prices now, by variant, for the audit trail. */
  was: { variant_id: string; amount: number }[];
  actor: AuditActor;
};

type MetaInput = Pick<
  Input,
  "price_list_id" | "campaign" | "before" | "sold_out" | "sold_out_before"
>;

const metadataStep = createStep(
  "set-price-list-campaign",
  async (input: MetaInput, { container }) => {
    await container.resolve(Modules.PRICING).updatePriceLists([
      {
        id: input.price_list_id,
        metadata: {
          [CAMPAIGN_KEY]: input.campaign,
          ...(input.sold_out && { [SOLD_OUT_KEY]: input.sold_out }),
        },
      },
    ]);
    return new StepResponse(undefined, input);
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container.resolve(Modules.PRICING).updatePriceLists([
      {
        id: undo.price_list_id,
        metadata: {
          [CAMPAIGN_KEY]: undo.before ?? null,
          ...(undo.sold_out && { [SOLD_OUT_KEY]: undo.sold_out_before }),
        },
      },
    ]);
  },
);

/** Prices per `price_list.campaign.prices` entry: well under the stored size (16 KB). */
export const AUDIT_PRICES_PER_ENTRY = 100;

type Entry = Omit<AuditInput, "actor">;
type Amount = { variant_id: string; amount: number };
type Kept = Record<string, StoredPrice[]> | null;

/**
 * The prices before and after per variant, a part at a time. `kept: true`: the copy kept aside for
 * a sold-out flash product (issue 2428), not a price in the list.
 */
export function auditPrices(
  priceListId: string,
  list: { was: Amount[]; now: Amount[] },
  kept: { was: Kept; now: Kept },
  more: Record<string, unknown> = {},
): Entry[] {
  const compared = (was: Amount[], now: Amount[], mark: object) => {
    const [before, after] = [was, now].map((p) => new Map(p.map((x) => [x.variant_id, x.amount])));
    return [...new Set([...before!.keys(), ...after!.keys()])].sort().map((variant_id) => ({
      variant_id,
      was: before!.get(variant_id) ?? null,
      now: after!.get(variant_id) ?? null,
      ...mark,
    }));
  };
  const rows = [
    ...compared(list.was, list.now, {}),
    ...compared(Object.values(kept.was ?? {}).flat(), Object.values(kept.now ?? {}).flat(), {
      kept: true,
    }),
  ];
  const parts = Math.ceil(rows.length / AUDIT_PRICES_PER_ENTRY);
  return Array.from({ length: parts }, (_, i) => ({
    action: "price_list.campaign.prices",
    entity_type: "price_list",
    entity_id: priceListId,
    before: null,
    after: {
      ...more,
      part: i + 1,
      of: parts,
      prices: rows.slice(i * AUDIT_PRICES_PER_ENTRY, (i + 1) * AUDIT_PRICES_PER_ENTRY),
    },
  }));
}

/**
 * The fill's activity log entries. The first holds what a reader needs first (the Owner's reason,
 * the discount, the counts) before the long scope, so a cut never loses them; the number below the
 * margin and the settings sit in cost fields (`margin`, `price_campaign`), shown only with
 * cost.view. Then the prices per variant, before and after, a part at a time.
 */
export function campaignAudit(input: Omit<Input, "actor">): Entry[] {
  const { below_margin: below = 0, ...skipped } = input.counts.skipped;
  const main: Entry = {
    action: "price_list.campaign.update",
    entity_type: "price_list",
    entity_id: input.price_list_id,
    before: { prices: input.delete.length, [CAMPAIGN_KEY]: input.before ?? null },
    after: {
      ...(input.reason ? { reason: input.reason } : {}),
      discount: { type: input.campaign.type, value: input.campaign.value },
      products: input.counts.products,
      variants: input.counts.variants,
      skipped,
      margin: { below_margin: below },
      [CAMPAIGN_KEY]: input.campaign,
    },
  };
  const prices = auditPrices(
    input.price_list_id,
    { was: input.was, now: input.create },
    { was: input.sold_out_before, now: input.sold_out },
  );
  return [main, ...prices];
}

/** Fail-closed, last: the entries in one write, or the workflow's changes are undone. */
const recordCampaignAuditStep = createStep(
  "record-price-campaign-audit",
  async (input: Input, { container }) => {
    const entries = await recordAudits(container, input.actor, campaignAudit(input));
    return new StepResponse(entries.length);
  },
);

export const fillPriceCampaignWorkflow = createWorkflow("fill-price-campaign", (input: Input) => {
  const data = transform({ input }, ({ input }) => ({
    data: {
      id: input.price_list_id,
      create: input.create.map((p) => ({ ...p, currency_code: CURRENCY })),
      update: [],
      delete: input.delete,
    },
  }));
  // The settings first (undone on failure): a crash between the two leaves a list marked as a
  // campaign, which the next fill may replace, not one that looks priced by hand.
  metadataStep(input);
  // All deleted and created in one call. That is safe only without `min_quantity` and
  // `max_quantity`: with them Medusa takes a created price for the saved one it equals, and the
  // delete then removes it (issue 2436). A campaign with quantities must update in place.
  batchPriceListPricesWorkflow.runAsStep({ input: data });
  recordCampaignAuditStep(input);
  return new WorkflowResponse(input.counts);
});
