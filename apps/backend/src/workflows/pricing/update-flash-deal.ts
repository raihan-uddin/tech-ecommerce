import { MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import {
  dealQuantities,
  FLASH_KEY,
  hasRules,
  isFlash,
  LIST_FIELDS,
  listProductIds,
  QUANTITIES_KEY,
  type FlashList,
} from "../../lib/flash-deal";

// The flash-deal mark and the deal quantities of a price list (issue 1073, `prices.edit`): two
// metadata keys of the list (lib/flash-deal.ts). Audited fail-closed as
// `price_list.flash_deal.update`: a failed audit write puts the old values back.

type Input = {
  price_list_id: string;
  /** Mark or unmark the list; omitted = unchanged. */
  flash_deal?: boolean | undefined;
  /** Deal quantity by product id; null removes one. Products not named keep theirs. */
  quantities?: Record<string, number | null> | undefined;
  actor: AuditActor;
};

type Snapshot = { flash_deal: boolean; quantities: Record<string, number> };

const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

const updateStep = createStep(
  "update-price-list-flash-deal",
  async ({ price_list_id, flash_deal, quantities }: Input, { container }) => {
    const pricing = container.resolve(Modules.PRICING);
    const [list] = (await pricing.listPriceLists(
      { id: [price_list_id] },
      { select: LIST_FIELDS, take: 1 },
    )) as FlashList[];
    if (!list) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Price list not found");

    const before: Snapshot = {
      flash_deal: isFlash(list),
      quantities: dealQuantities(list.metadata),
    };
    const after: Snapshot = {
      flash_deal: flash_deal ?? before.flash_deal,
      quantities: { ...before.quantities },
    };
    if (flash_deal && !before.flash_deal) {
      if (list.type !== "sale") throw invalid("Only a Sale price list can be a flash deal.");
      if (hasRules(list)) {
        throw invalid(
          "Only a price list for every shopper can be a flash deal. Remove its customer groups first.",
        );
      }
      if (!list.starts_at || !list.ends_at) {
        throw invalid(
          "Give the price list a start and an end date first: the countdown runs to the end, and claimed units are counted from the start.",
        );
      }
      if (new Date(list.starts_at) >= new Date(list.ends_at)) {
        throw invalid("The price list must end after it starts.");
      }
    }
    if (quantities && Object.keys(quantities).length) {
      const inList = new Set(await listProductIds(container, price_list_id));
      const unknown = Object.keys(quantities).filter((id) => !inList.has(id));
      if (unknown.length) {
        throw invalid(`Not a product of this price list: ${unknown.join(", ")}`);
      }
      for (const [id, n] of Object.entries(quantities)) {
        if (n === null) delete after.quantities[id];
        else after.quantities[id] = n;
      }
    }

    // Medusa merges price-list metadata key by key, so only these two keys are touched.
    // The quantities are one key, read and written whole: two staff saving at the same moment
    // can lose one of the two changes (accepted; the widget shows what was saved).
    const write = (s: Snapshot) =>
      pricing.updatePriceLists([
        {
          id: price_list_id,
          metadata: { [FLASH_KEY]: s.flash_deal, [QUANTITIES_KEY]: s.quantities },
        },
      ]);
    await write(after);
    return new StepResponse({ before, after }, { price_list_id, before });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await container.resolve(Modules.PRICING).updatePriceLists([
      {
        id: undo.price_list_id,
        metadata: {
          [FLASH_KEY]: undo.before.flash_deal,
          [QUANTITIES_KEY]: undo.before.quantities,
        },
      },
    ]);
  },
);

export const updateFlashDealWorkflow = createWorkflow(
  "update-price-list-flash-deal",
  (input: Input) => {
    const change = updateStep(input);
    recordAuditStep(
      transform({ input, change }, ({ input, change }) => ({
        actor: input.actor,
        action: "price_list.flash_deal.update",
        entity_type: "price_list",
        entity_id: input.price_list_id,
        before: change.before,
        after: change.after,
      })),
    );
    return new WorkflowResponse(change);
  },
);
