import { InventoryLevelWorkflowEvents, Modules } from "@medusajs/framework/utils";
import { createStep, StepResponse, type WorkflowData } from "@medusajs/framework/workflows-sdk";
import { emitEventStep } from "@medusajs/medusa/core-flows";

type Where = { inventory_item_id: string; location_id: string[] };

const levelIdsStep = createStep("changed-stock-levels", async (where: Where, { container }) => {
  const levels = await container
    .resolve(Modules.INVENTORY)
    .listInventoryLevels(where, { select: ["id"] });
  return new StepResponse(levels.map(({ id }) => ({ id })));
});

/**
 * Tells the search index, the storefront and the back-in-stock notices about written levels, after
 * the commit. A server stop right before it loses this; then the `retry-failed-emails` job sends
 * the notices, `search-reindex` repairs the search at night, and pages renew by their own age.
 */
export const stockChanged = (where: WorkflowData<Where>) =>
  emitEventStep({ eventName: InventoryLevelWorkflowEvents.UPDATED, data: levelIdsStep(where) });
