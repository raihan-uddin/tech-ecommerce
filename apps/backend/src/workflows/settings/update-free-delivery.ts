import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { readFreeDelivery, restoreFreeDelivery, setFreeDelivery } from "../../lib/free-delivery";

// Free delivery amount (issue 964): write the waiver prices on the home-delivery shipping
// options, then the audit entry (fail-closed: if it fails, the prices are put back).

type Input = { free_over: number | null; actor: AuditActor };

const setFreeDeliveryStep = createStep(
  "set-free-delivery",
  async ({ free_over }: Input, { container }) => {
    const previous = await readFreeDelivery(container);
    const removed = await setFreeDelivery(container, free_over);
    return new StepResponse({ previous }, removed);
  },
  async (removed, { container }) => {
    if (removed) await restoreFreeDelivery(container, removed);
  },
);

export const updateFreeDeliveryWorkflow = createWorkflow("update-free-delivery", (input: Input) => {
  const result = setFreeDeliveryStep(input);
  recordAuditStep(
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      action: "settings.delivery.update",
      entity_type: "shop_setting",
      entity_id: "delivery",
      before: { free_over: result.previous },
      after: { free_over: input.free_over },
    })),
  );
  return new WorkflowResponse(result);
});
