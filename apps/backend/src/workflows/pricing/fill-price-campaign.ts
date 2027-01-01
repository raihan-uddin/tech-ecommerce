import { Modules } from "@medusajs/framework/utils";
import { batchPriceListPricesWorkflow } from "@medusajs/medusa/core-flows";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { SOLD_OUT_KEY, type StoredPrice } from "../../lib/flash-deal";
import { CAMPAIGN_KEY, type CampaignScope } from "../../lib/price-campaign";
import { CURRENCY } from "../../lib/seed-store";

// Fills a sale price list from a campaign (issue 2391, `prices.edit`): the list's prices become the
// planned ones (lib/price-campaign.ts) and its metadata keeps the scope. Audited fail-closed as
// `price_list.campaign.update`: a failed audit write puts the old prices and metadata back.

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

export const fillPriceCampaignWorkflow = createWorkflow("fill-price-campaign", (input: Input) => {
  const data = transform({ input }, ({ input }) => ({
    data: {
      id: input.price_list_id,
      create: input.create.map((p) => ({ ...p, currency_code: CURRENCY })),
      update: [],
      delete: input.delete,
    },
  }));
  batchPriceListPricesWorkflow.runAsStep({ input: data });
  metadataStep(input);
  recordAuditStep(
    transform({ input }, ({ input }) => ({
      actor: input.actor,
      action: "price_list.campaign.update",
      entity_type: "price_list",
      entity_id: input.price_list_id,
      before: { campaign: input.before ?? null, prices: input.delete.length },
      after: {
        campaign: input.campaign,
        ...input.counts,
        ...(input.reason ? { reason: input.reason } : {}),
      },
    })),
  );
  return new WorkflowResponse(input.counts);
});
