import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { capturePaymentWorkflow } from "@medusajs/medusa/core-flows";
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
      provider_id: string;
      currency_code: string;
      captures?: { id: string; amount: unknown; created_at: string | Date }[] | null;
    }[];
  }[];
};

/**
 * The captures by hand that the order's balance does not have yet, as its transactions. Decided by the
 * payment's provider: a gateway's capture is never added here. Only later ones than the balance has: an
 * older one may be the same money recorded twice, so people look at it first
 * (docs/runbooks/half-cancelled-orders.md, section 5).
 */
async function notBooked(container: MedusaContainer, orderId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "id",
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
    .flatMap((p) => (p.captures ?? []).map((c) => ({ ...c, currency_code: p.currency_code })));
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
    .filter((c) => !known.has(c.id) && at(c) > last)
    .map((c) => ({
      order_id: orderId,
      amount: Number(c.amount),
      currency_code: c.currency_code,
      reference: "capture",
      reference_id: c.id,
    }));
}

/**
 * Adds what is missing in the order's balance, and says how many taka; 0 when it is right. Records no
 * new money. The caller holds the order's lock. When it fails, the owner gets an email (infra/scripts/log-alerts.sh).
 */
export async function bookCaptures(container: MedusaContainer, orderId: string): Promise<number> {
  for (let tried = 1; ; tried++) {
    try {
      const missing = await notBooked(container, orderId);
      if (missing.length) {
        await container.resolve(Modules.ORDER).addOrderTransactions(missing);
      }
      return missing.reduce((sum, t) => sum + t.amount, 0);
    } catch (err) {
      if (tried < TRIES) continue;
      const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
      logger.error(`${JOB_ALERT} recorded cash not in the order's balance: ids=${orderId}`);
      logger.error(`[cash payment] ${orderId}: ${(err as Error).message}`);
      throw err;
    }
  }
}

/**
 * Records cash on a payment, once: an error after the money was saved is no error for the caller, or
 * staff would record it again. The caller holds the order's lock, and has called `bookCaptures` before
 * it read what is owed.
 */
export async function captureCash(
  container: MedusaContainer,
  orderId: string,
  input: { payment_id: string; amount: number; captured_by?: string | null },
): Promise<void> {
  const { captured_by, ...money } = input;
  try {
    await capturePaymentWorkflow(container).run({
      input: { ...money, ...(captured_by && { captured_by }) },
    });
  } catch (err) {
    if (!(await notBooked(container, orderId)).length) throw err;
    // Still missing: the alert is sent, and the next press adds it first.
    await bookCaptures(container, orderId).catch(() => undefined);
  }
}

/** After `holdOrderLock` on Medusa's own "Capture payment" and "Mark as paid": before and after them. */
export async function bookCapturesAround(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const orderId = res.locals.lockedOrderId as string | undefined;
  if (!orderId) return next();
  await bookCaptures(req.scope, orderId);
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    res.json = json;
    void bookCaptures(req.scope, orderId)
      .catch(() => undefined)
      .finally(() => json(body));
    return res;
  }) as typeof res.json;
  next();
}
