import type { MedusaContainer } from "@medusajs/framework/types";
import { cancelOrderWorkflow } from "@medusajs/medusa/core-flows";
import {
  ContainerRegistrationKeys,
  Modules,
  PaymentCollectionStatus,
} from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { BY_HAND, closeSession, openByHand } from "../../lib/cash-payment";
import { realOrderNumber } from "../../lib/order-number";
import { JOB_ALERT } from "../../lib/job-alerts";

type OpenPayment = {
  id: string;
  payment_collection_id: string;
  payment_session_id: string;
  provider_id: string;
  amount: number;
  currency_code: string;
  canceled_at: string | null;
  captures?: { id: string }[];
  payment_session?: { metadata?: Record<string, unknown> | null } | null;
  /** Set when an earlier failure left it closed: the order may have changed since. */
  owed?: number;
};

type Collection = { id: string; status: string; created_at: string; payments?: OpenPayment[] };

type Undo = { order_id: string; display_id: number; open: OpenPayment[]; not_paid: string[] };

const TRIES = 3;

async function makePayable(container: MedusaContainer, undo: Undo) {
  const order = await container.resolve(Modules.ORDER).retrieveOrder(undo.order_id);
  if (order.status === "canceled") return;
  const module = container.resolve(Modules.PAYMENT);
  for (const p of undo.open) {
    const { amount: closedAmount, currency_code } = p;
    const amount = p.owed ?? closedAmount;
    const { payments = [], payment_sessions = [] } = await module.retrievePaymentCollection(
      p.payment_collection_id,
      { relations: ["payments.captures", "payment_sessions"] },
    );
    const now = payments.find((x) => x.id === p.id);
    // Never closed, or its money arrived while the cancel ran: never ask for it twice.
    if (!now?.canceled_at || now.captures?.length) continue;
    await closeSession(module, p);
    if (amount !== closedAmount) {
      await module.updatePaymentCollections(p.payment_collection_id, { amount });
    }
    await openByHand(
      module,
      p.payment_collection_id,
      {
        provider_id: p.provider_id,
        amount,
        currency_code,
        // Keeps what a parcel left to collect (`cash_out`, issue 1845).
        metadata: { ...p.payment_session?.metadata, replaces: p.id },
      },
      // On a second try, carry on with the session the first one opened.
      payment_sessions.find((s) => s.metadata?.replaces === p.id && Number(s.amount) === amount),
    );
  }
  if (!undo.not_paid.length) return;
  const due = await module.listPaymentCollections(
    { id: undo.not_paid },
    { relations: ["payments.captures"] },
  );
  const unpaid = due.filter(
    (c) =>
      c.status === PaymentCollectionStatus.CANCELED && !c.payments?.some((p) => p.captures?.length),
  );
  if (unpaid.length) {
    await module.updatePaymentCollections(
      { id: unpaid.map((c) => c.id) },
      { status: PaymentCollectionStatus.NOT_PAID },
    );
  }
}

/**
 * Changes nothing itself. Medusa's cancel has no undo for the payment: when a later step fails, the
 * order is open again with its stock reserved, but its payment stays cancelled and nobody can take
 * the money (issue 1708). As this step comes before the cancel, its undo runs after all of Medusa's
 * own. It replaces each payment that cancel closed with a new uncaptured one, same provider and
 * amount, and sets the collections still to be paid (an order staff edited) back to "not paid".
 * Cash on delivery and showroom payments only. A payment with money taken is left alone, also when
 * the money arrived during the cancel (Medusa closes that one too); this never captures or refunds.
 * What an earlier failure left closed is tried again here, for what the order owes now.
 */
const keepPayableStep = createStep(
  "keep-order-payable",
  async ({ order_id }: { order_id: string }, { container }) => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: [
        "display_id",
        "payment_collections.id",
        "summary.*",
        "payment_collections.status",
        "payment_collections.created_at",
        "payment_collections.payments.*",
        "payment_collections.payments.captures.id",
        "payment_collections.payments.payment_session.metadata",
      ],
      filters: { id: order_id },
    });
    const row = data[0] as unknown as
      | {
          display_id: number;
          summary?: { pending_difference?: number };
          payment_collections?: Collection[];
        }
      | undefined;
    const collections = row?.payment_collections ?? [];
    const payments = collections.flatMap((c) => c.payments ?? []);
    const replaced = payments.map((p) => p.payment_session?.metadata?.replaces);
    // Closed by an earlier cancel whose repair failed: only in the newest collection, as an edit
    // closes the older ones for good, and only while the order still owes money.
    const newest = collections.reduce<Collection | undefined>(
      (a, c) => (a && new Date(a.created_at) > new Date(c.created_at) ? a : c),
      undefined,
    );
    const owed = Number(row?.summary?.pending_difference ?? 0);
    const leftClosed = owed > 0 ? newest?.id : undefined;
    return new StepResponse(undefined, {
      order_id,
      display_id: row?.display_id ?? 0,
      open: payments
        .filter(
          (p) =>
            BY_HAND.includes(p.provider_id) &&
            !p.captures?.length &&
            (!p.canceled_at ||
              (p.payment_collection_id === leftClosed && !replaced.includes(p.id))),
        )
        .map((p) => (p.canceled_at ? { ...p, owed } : p)),
      not_paid: collections
        .filter(
          (c) =>
            c.status === PaymentCollectionStatus.NOT_PAID ||
            (c.id === leftClosed &&
              c.status === PaymentCollectionStatus.CANCELED &&
              !c.payments?.length),
        )
        .map((c) => c.id),
    } satisfies Undo);
  },
  async (undo, { container }) => {
    if (!undo) return;
    // Never throws: the undo of the calling workflow's earlier steps still has to run.
    for (let tried = 1; ; tried++) {
      try {
        return await makePayable(container, undo);
      } catch (err) {
        if (tried < TRIES) continue;
        const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
        // log-alerts.sh emails the first line: the record id only.
        logger.error(
          `${JOB_ALERT} order cannot be paid after an undone cancel: ids=${undo.order_id}`,
        );
        const number = realOrderNumber(undo.display_id);
        logger.error(
          `[order cancel] ORDER ${number === null ? undo.order_id : `#${number}`} CANNOT BE PAID: its cancel failed and was undone, ` +
            `but its payment could not be opened again (${undo.order_id}): ${(err as Error).message}`,
        );
        return;
      }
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
