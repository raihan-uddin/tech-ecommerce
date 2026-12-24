import { cancelOrderWorkflow } from "@medusajs/medusa/core-flows";
import {
  ContainerRegistrationKeys,
  Modules,
  PaymentSessionStatus,
} from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { COD_PROVIDER, SHOWROOM_PROVIDER } from "../../lib/seed-store";

type OpenPayment = {
  id: string;
  payment_collection_id: string;
  payment_session_id: string;
  provider_id: string;
  amount: number;
  currency_code: string;
  canceled_at: string | null;
};

/** Paid by hand: opening a payment again calls no gateway. */
const BY_HAND = [COD_PROVIDER, SHOWROOM_PROVIDER];

/**
 * Changes nothing itself. Medusa's cancel has no undo for the payment: when a later step fails, the
 * order is open again with its stock reserved, but its payment stays cancelled and nobody can take
 * the money (issue 1708). As this step comes before the cancel, its undo runs after all of Medusa's
 * own: it replaces each payment that cancel closed with a new uncaptured one, same provider and
 * amount. Cash on delivery and showroom payments only. Medusa's cancel never closes a captured
 * payment, so those are left alone, and this never captures or refunds.
 */
const keepPayableStep = createStep(
  { name: "keep-order-payable", maxRetries: 2 },
  async ({ order_id }: { order_id: string }, { container }) => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: ["payment_collections.payments.*"],
      filters: { id: order_id },
    });
    const collections = (data[0]?.payment_collections ?? []) as unknown as {
      payments?: OpenPayment[];
    }[];
    const open = collections
      .flatMap((c) => c.payments ?? [])
      .filter((p) => !p.canceled_at && BY_HAND.includes(p.provider_id));
    return new StepResponse(undefined, { order_id, open });
  },
  async (undo, { container }) => {
    if (!undo?.open.length) return;
    const order = await container.resolve(Modules.ORDER).retrieveOrder(undo.order_id);
    if (order.status === "canceled") return;
    const module = container.resolve(Modules.PAYMENT);
    for (const p of undo.open) {
      const { amount, currency_code } = p;
      const { payments = [], payment_sessions = [] } = await module.retrievePaymentCollection(
        p.payment_collection_id,
        { relations: ["payments", "payment_sessions"] },
      );
      if (!payments.find((x) => x.id === p.id)?.canceled_at) continue; // never closed
      // The closed session would still count in the collection's authorised amount.
      await module.updatePaymentSession({
        id: p.payment_session_id,
        data: {},
        amount,
        currency_code,
        status: PaymentSessionStatus.CANCELED,
      });
      // This undo is retried when it fails: carry on with the session it already opened.
      const session =
        payment_sessions.find((s) => s.metadata?.replaces === p.id) ??
        (await module.createPaymentSession(p.payment_collection_id, {
          provider_id: p.provider_id,
          amount,
          currency_code,
          data: {},
          metadata: { replaces: p.id },
        }));
      await module.authorizePaymentSession(session.id, {});
    }
  },
);

/**
 * Medusa's cancel, for every way an order is cancelled here: staff, the customer, and the pickup
 * hold. When it, or a later step of the calling workflow, fails, the order can still be paid.
 */
export const cancelOrderPayableWorkflow = createWorkflow(
  "cancel-order-payable",
  (input: { order_id: string; canceled_by?: string }) => {
    keepPayableStep(input);
    cancelOrderWorkflow.runAsStep({ input });
    return new WorkflowResponse(undefined);
  },
);
