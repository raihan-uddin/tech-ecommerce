import { cancelOrderWorkflow } from "@medusajs/medusa/core-flows";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep } from "../../lib/audit/record";
import { shopperActor } from "../../lib/google-customer";
import type { CustomerCancel } from "../../lib/order-cancel";
import { restoreOrderMetadataKey, writeOrderMetadataKey } from "../../lib/order-metadata";

// Customer self-cancel (issue 1554). The route checks ownership and `cancelBlock` inside the
// order's metadata lock (issue 1539) and then runs this: it records who cancelled and why in
// `metadata.customer_cancel`, runs Medusa's cancel-order workflow (reservations released, payments
// cancelled, `order.canceled` emitted, so the customer's email goes out) and writes the audit
// entry. `outcome: "requested"` (a paid-online order) records the request only: staff cancel and
// refund it by hand. Audited as the shopper with no IP or browser, and without the reason text.

type Input = {
  order_id: string;
  by: CustomerCancel["by"];
  reason: string | null;
  outcome: CustomerCancel["outcome"];
  /** The signed-in customer's id; empty for a guest. */
  customer_id?: string;
};

const recordCustomerCancelStep = createStep(
  "record-customer-cancel",
  async (input: Input, { container }) => {
    const value: CustomerCancel = {
      at: new Date().toISOString(),
      by: input.by,
      reason: input.reason,
      outcome: input.outcome,
    };
    const { before } = await writeOrderMetadataKey(
      container,
      input.order_id,
      "customer_cancel",
      () => value,
    );
    return new StepResponse(value, { id: input.order_id, before });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await restoreOrderMetadataKey(container, undo.id, "customer_cancel", undo.before);
  },
);

export const customerCancelOrderWorkflow = createWorkflow(
  "customer-cancel-order",
  (input: Input) => {
    const recorded = recordCustomerCancelStep(input);
    when({ input }, ({ input }) => input.outcome === "cancelled").then(() => {
      cancelOrderWorkflow.runAsStep({
        input: transform({ input }, ({ input }) => ({
          order_id: input.order_id,
          canceled_by: input.customer_id,
        })),
      });
    });
    recordAuditStep(
      transform({ input }, ({ input }) => ({
        actor: shopperActor(),
        action:
          input.outcome === "cancelled" ? "order.customer_cancel" : "order.customer_cancel_request",
        entity_type: "order",
        entity_id: input.order_id,
        after: { by: input.by, outcome: input.outcome, reason_given: !!input.reason },
      })),
    );
    return new WorkflowResponse(recorded);
  },
);
