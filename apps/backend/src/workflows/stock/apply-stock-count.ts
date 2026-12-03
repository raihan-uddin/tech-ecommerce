import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { batchInventoryItemLevelsWorkflow } from "@medusajs/medusa/core-flows";
import { recordAudits, type AuditActor } from "../../lib/audit/record";
import type { CountChange } from "../../lib/stock-count";

// Stock count upload (#318): the counted quantities are written through Medusa's inventory
// workflow (module events → search index and storefront follow), then one audit entry per
// changed level, all carrying the batch id. Fail-closed: if the audit cannot be written, the
// stock levels are put back.

type Input = { batch_id: string; changes: CountChange[]; actor: AuditActor };

const recordCountAuditStep = createStep(
  "record-stock-count-audit",
  async ({ batch_id, changes, actor }: Input, { container }) => {
    const entries = await recordAudits(
      container,
      actor,
      changes.map((c) => ({
        action: "stock.count",
        entity_type: "stock_count",
        entity_id: batch_id,
        before: { stocked_quantity: c.from },
        after: {
          stocked_quantity: c.to,
          sku: c.sku,
          location: c.location,
          inventory_item_id: c.inventory_item_id,
        },
      })),
    );
    return new StepResponse(entries.length);
  },
);

export const applyStockCountWorkflow = createWorkflow("apply-stock-count", (input: Input) => {
  const levels = transform(input, ({ changes }) => {
    const level = (c: CountChange) => ({
      inventory_item_id: c.inventory_item_id,
      location_id: c.location_id,
      stocked_quantity: c.to,
    });
    return {
      create: changes.filter((c) => !c.level_id).map(level),
      update: changes.filter((c) => c.level_id).map((c) => ({ id: c.level_id!, ...level(c) })),
      delete: [],
    };
  });
  batchInventoryItemLevelsWorkflow.runAsStep({ input: levels });
  const audited = recordCountAuditStep(input);
  return new WorkflowResponse(audited);
});
