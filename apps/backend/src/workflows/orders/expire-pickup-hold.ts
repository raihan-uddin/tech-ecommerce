import { cancelOrderWorkflow } from "@medusajs/medusa/core-flows";
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  PaymentSessionStatus,
} from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep } from "../../lib/audit/record";
import { holdBlock, loadHold, type HoldBlock } from "../../lib/pickup-hold";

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

type OpenPayment = {
  id: string;
  payment_collection_id: string;
  payment_session_id: string;
  provider_id: string;
  amount: number;
  currency_code: string;
  canceled_at: string | null;
};

/**
 * Changes nothing itself. Medusa's cancel has no undo for the payment: when a later step fails, the
 * order is open again with its stock reserved, but its payment stays cancelled and nobody can take
 * the money at the counter (issue 1708). As this step comes before the cancel, its undo runs after
 * all of Medusa's own: it replaces each payment that cancel closed with a new uncaptured one, same
 * provider and amount. Showroom payments only (checked above), so no gateway is called, and it
 * never captures or refunds.
 */
const keepPayableStep = createStep(
  { name: "keep-pickup-order-payable", maxRetries: 2 },
  async ({ order_id }: { order_id: string }, { container }) => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: ["payment_collections.payments.*"],
      filters: { id: order_id },
    });
    const { payment_collections } = data[0] as unknown as {
      payment_collections: { payments: OpenPayment[] }[];
    };
    const open = payment_collections.flatMap((c) => c.payments).filter((p) => !p.canceled_at);
    return new StepResponse(undefined, { order_id, open });
  },
  async (undo, { container }) => {
    if (!undo) return;
    const order = await container.resolve(Modules.ORDER).retrieveOrder(undo.order_id);
    if (order.status !== "pending") return;
    const payments = container.resolve(Modules.PAYMENT);
    for (const { payment_collection_id, payment_session_id, ...p } of undo.open) {
      const { payments: now = [] } = await payments.retrievePaymentCollection(
        payment_collection_id,
        { relations: ["payments"] },
      );
      // Never cancelled, or already replaced (this undo is retried when it fails).
      if (now.some((x) => !x.canceled_at)) continue;
      const { amount, currency_code } = p;
      // The closed session would still count in the collection's authorised amount.
      await payments.updatePaymentSession({
        id: payment_session_id,
        data: {},
        amount,
        currency_code,
        status: PaymentSessionStatus.CANCELED,
      });
      const session = await payments.createPaymentSession(payment_collection_id, {
        provider_id: p.provider_id,
        amount,
        currency_code,
        data: {},
      });
      await payments.authorizePaymentSession(session.id, {});
    }
  },
);

export const expirePickupHoldWorkflow = createWorkflow("expire-pickup-hold", (input: Input) => {
  validatePickupHoldStep({ order_id: input.order_id, cutoff: input.cutoff });
  keepPayableStep({ order_id: input.order_id });
  cancelOrderWorkflow.runAsStep({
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
