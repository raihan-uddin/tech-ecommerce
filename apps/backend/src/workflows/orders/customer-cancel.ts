import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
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
import {
  CANCEL_FIELDS,
  cancelBlock,
  type CancelBlock,
  type CancelRow,
  type CustomerCancel,
} from "../../lib/order-cancel";
import { MONEY_NOT_REFUNDED } from "../../lib/payments/gateway-refunds";
import { restoreOrderMetadataKey, writeOrderMetadataKey } from "../../lib/order-metadata";
import { cancelOrderPayableWorkflow } from "./cancel-order";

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

const REFUSED = "order_not_cancellable:";

/** The block a refused `validateCustomerCancelStep` carried, or null for any other error. */
export function blockFromError(err: unknown): CancelBlock | null {
  // The workflow engine rethrows a serialised copy of the step error, not the Error itself.
  const m = (err as { message?: unknown } | null)?.message;
  if (typeof m !== "string") return null;
  // Money arrived after our own last check: Medusa's cancel stopped (cancel-guard.ts).
  if (m === MONEY_NOT_REFUNDED) return "paid_online";
  if (!m.startsWith(REFUSED)) return null;
  const b = m.slice(REFUSED.length);
  return b === "canceled" || b === "packed" || b === "paid_online" ? b : null;
}

/**
 * The last check, right before Medusa's cancel (security review L1): captures and fulfilments
 * read again. The route checked under the order lock, but the core payment-capture route does
 * not take it; a capture in between must not be refunded automatically.
 */
const validateCustomerCancelStep = createStep(
  "validate-customer-cancel",
  async (input: { order_id: string }, { container }) => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: CANCEL_FIELDS,
      filters: { id: input.order_id },
    });
    const block = data[0] ? cancelBlock(data[0] as unknown as CancelRow) : "canceled";
    if (block) throw new MedusaError(MedusaError.Types.NOT_ALLOWED, `${REFUSED}${block}`);
    return new StepResponse(true);
  },
);

export const customerCancelOrderWorkflow = createWorkflow(
  "customer-cancel-order",
  (input: Input) => {
    const recorded = recordCustomerCancelStep(input);
    when({ input }, ({ input }) => input.outcome === "cancelled").then(() => {
      validateCustomerCancelStep({ order_id: input.order_id });
      cancelOrderPayableWorkflow.runAsStep({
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
