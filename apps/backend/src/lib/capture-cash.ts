import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { capturePaymentWorkflow } from "@medusajs/medusa/core-flows";
import { auditActor } from "./audit/actor";
import { type AuditActor, recordAuditWithRetry } from "./audit/record";
import { BY_HAND } from "./cash-payment";
import { JOB_ALERT } from "./job-alerts";

// Medusa records money in two steps: a capture on the payment, then a transaction in the order's own
// balance. When only the first one is saved, the transaction is added here, so that the balance is
// right before anything else is recorded.

const TRIES = 3;

type Paid = {
  id: string;
  payment_collections?: {
    payments?: {
      id: string;
      provider_id: string;
      currency_code: string;
      captures?: { id: string; amount: unknown; created_at: string | Date }[] | null;
    }[];
  }[];
};

/**
 * The captures by hand that the order's balance does not have yet. Decided by the payment's provider: a
 * gateway's capture never counts here. `late`: made after every one that the balance has. An earlier one
 * may be the same money recorded twice.
 */
async function notBooked(container: MedusaContainer, orderId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "id",
      "payment_collections.payments.id",
      "payment_collections.payments.provider_id",
      "payment_collections.payments.currency_code",
      "payment_collections.payments.captures.id",
      "payment_collections.payments.captures.amount",
      "payment_collections.payments.captures.created_at",
    ],
    filters: { id: orderId },
  });
  const captures = ((data[0] as unknown as Paid | undefined)?.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .filter((p) => BY_HAND.includes(p.provider_id))
    .flatMap((p) => (p.captures ?? []).map((c) => ({ ...c, payment: p })));
  if (!captures.length) return [];
  const booked = await container
    .resolve(Modules.ORDER)
    .listOrderTransactions(
      { order_id: orderId, reference: "capture", reference_id: captures.map((c) => c.id) },
      { select: ["reference_id"], take: captures.length },
    );
  const known = new Set(booked.map((t) => t.reference_id));
  const at = (c: (typeof captures)[number]) => +new Date(c.created_at);
  const last = Math.max(0, ...captures.filter((c) => known.has(c.id)).map(at));
  return captures
    .filter((c) => !known.has(c.id))
    .map((c) => ({
      late: at(c) > last,
      payment_id: c.payment.id,
      transaction: {
        order_id: orderId,
        amount: Number(c.amount),
        currency_code: c.payment.currency_code,
        reference: "capture",
        reference_id: c.id,
      },
    }));
}

export type Balance = {
  /** Taka added to the balance now. */
  added: number;
  /** Cash is still missing there, perhaps the same money twice: people look first. */
  unclear: boolean;
};

/**
 * Adds a capture that is missing in the order's balance, when it is the only one and the last. Any other
 * is left to people (docs/runbooks/half-cancelled-orders.md, section 6). Records no new money. The caller
 * holds the order's lock. When it fails, the owner gets an email (infra/scripts/log-alerts.sh).
 */
export async function bookCaptures(
  container: MedusaContainer,
  orderId: string,
  actor: AuditActor,
): Promise<Balance> {
  for (let tried = 1; ; tried++) {
    try {
      const missing = await notBooked(container, orderId);
      const [only] = missing;
      if (!only || missing.length > 1 || !only.late) return { added: 0, unclear: !!only };
      const { transaction, payment_id } = only;
      await container.resolve(Modules.ORDER).addOrderTransactions([transaction]);
      await recordAuditWithRetry(container, {
        actor,
        action: "payment.balance_corrected",
        entity_type: "order",
        entity_id: orderId,
        after: { added: transaction.amount, payment: payment_id },
      });
      return { added: transaction.amount, unclear: false };
    } catch (err) {
      if (tried < TRIES) continue;
      const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
      logger.error(`${JOB_ALERT} recorded cash not in the order's balance: ids=${orderId}`);
      logger.error(`[cash payment] ${orderId}: ${(err as Error).message}`);
      throw err;
    }
  }
}

/** `captureCash` saved nothing: the balance lacks cash that was recorded before. */
export class LookFirstError extends Error {
  constructor() {
    super("The order's balance lacks recorded cash");
  }
}

/**
 * Records cash on a payment, once: an error after the money was saved is no error for the caller, or
 * staff would record it again. So when this throws, no money was saved. The caller holds the order's
 * lock, and has called `bookCaptures` before it read what is owed. Never while the balance lacks other
 * cash (`LookFirstError`): Medusa would book that with this amount.
 */
export async function captureCash(
  container: MedusaContainer,
  orderId: string,
  input: { payment_id: string; amount: number },
  actor: AuditActor,
): Promise<void> {
  if ((await notBooked(container, orderId)).length) throw new LookFirstError();
  try {
    await capturePaymentWorkflow(container).run({
      input: { ...input, ...(actor.user_id && { captured_by: actor.user_id }) },
    });
  } catch (err) {
    if (!(await notBooked(container, orderId)).length) throw err;
    // Still missing: the alert is sent, and the next press or order change adds it first.
    await bookCaptures(container, orderId, actor).catch(() => undefined);
  }
}

export const LOOK_FIRST =
  "Nothing was recorded: money was recorded on this order before, but its balance does not show it. Perhaps the same money was recorded twice. Do not record or refund anything on this order now, and tell the developer the order number. / " +
  "কিছু রেকর্ড হয়নি: এই অর্ডারে আগে টাকা রেকর্ড হয়েছে, কিন্তু অর্ডারের হিসাবে তা দেখা যাচ্ছে না। হয়তো একই টাকা দুইবার রেকর্ড হয়েছে। এখন এই অর্ডারে কোনো টাকা রেকর্ড বা রিফান্ড করবেন না, আর ডেভেলপারকে অর্ডার নম্বরটি জানান।";

/**
 * After `holdOrderLock` on Medusa's own "Capture payment" and "Mark as paid": before and after them.
 * Medusa would book a missing capture with the new amount, so that is refused.
 */
export async function bookCapturesAround(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const orderId = res.locals.lockedOrderId as string | undefined;
  if (!orderId) return next();
  const actor = auditActor(req);
  if ((await bookCaptures(req.scope, orderId, actor)).unclear) {
    return void res
      .status(409)
      .json({ type: "not_allowed", code: "look_first", message: LOOK_FIRST });
  }
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    res.json = json;
    void bookCaptures(req.scope, orderId, actor)
      .catch(() => undefined)
      .finally(() => json(body));
    return res;
  }) as typeof res.json;
  next();
}
