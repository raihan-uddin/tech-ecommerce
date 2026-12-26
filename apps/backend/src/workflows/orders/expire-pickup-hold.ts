import { MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep } from "../../lib/audit/record";
import { holdBlock, loadHold, type HoldBlock } from "../../lib/pickup-hold";
import { cancelOrderPayableWorkflow } from "./cancel-order";

// Pickup hold expiry (issue 524), one order: checks it once more, runs Medusa's cancel-order
// workflow (reservations released, the uncaptured payment cancelled, `order.canceled` emitted, so
// the customer's "order cancelled" email goes out if that notification is on) and writes the
// audit entry as the system. The job (lib/pickup-hold.ts) runs it under the order's metadata lock.

type Input = {
  order_id: string;
  hold_hours: number;
  /** Orders placed before this instant have passed the hold time (ISO). */
  cutoff: string;
  placed_at: string;
};

const REFUSED = "pickup_hold_not_expired:";

/** True when the workflow stopped at its own check: the order was paid, packed or closed meanwhile. */
export function lateHoldBlock(err: unknown): boolean {
  // The workflow engine rethrows a serialised copy of the step error, not the Error itself.
  const m = (err as { message?: unknown } | null)?.message;
  return typeof m === "string" && m.startsWith(REFUSED);
}

/**
 * The last check, right before Medusa's cancel: the core capture and fulfilment routes do not
 * take the order lock, and Medusa's cancel would refund a capture that landed in between.
 */
const validatePickupHoldStep = createStep(
  "validate-pickup-hold",
  async (input: { order_id: string; cutoff: string }, { container }) => {
    const { order, pickup } = await loadHold(container, input.order_id);
    const block: HoldBlock | null = order
      ? holdBlock(order, pickup, new Date(input.cutoff))
      : "closed";
    if (block) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, `${REFUSED}${block}`);
    return new StepResponse(true);
  },
);

export const expirePickupHoldWorkflow = createWorkflow("expire-pickup-hold", (input: Input) => {
  validatePickupHoldStep({ order_id: input.order_id, cutoff: input.cutoff });
  cancelOrderPayableWorkflow.runAsStep({
    input: transform({ input }, ({ input }) => ({ order_id: input.order_id })),
  });
  recordAuditStep(
    transform({ input }, ({ input }) => ({
      actor: { user_id: null, role: null },
      action: "order.pickup_hold_expired",
      entity_type: "order",
      entity_id: input.order_id,
      before: { status: "pending" },
      after: { status: "canceled", hold_hours: input.hold_hours, placed_at: input.placed_at },
      source: "system" as const,
    })),
  );
  return new WorkflowResponse({ order_id: input.order_id });
});
