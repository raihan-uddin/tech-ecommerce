import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules, PaymentCollectionStatus } from "@medusajs/framework/utils";
import { createOrderPaymentCollectionWorkflow } from "@medusajs/medusa/core-flows";
import { type AuditActor, recordAuditWithRetry } from "./audit/record";
import { bookCaptures, captureCash, LookFirstError } from "./capture-cash";
import {
  BY_HAND,
  closePayments,
  keepCashOpen,
  openByHand,
  readCash,
  type Cash,
  type PaidLess,
} from "./cash-payment";

// Staff recorded that the customer paid less than was to be collected, and more of it comes in after
// all (issue 1965). It becomes a payment of its own, whose session says which closed one it belongs
// to (`late_for`): what came in later is the sum of these, kept nowhere else.

type AnyPayment = {
  id?: string;
  provider_id?: string;
  captures?: { amount: unknown }[] | null;
  payment_session?: { metadata?: { late_for?: unknown } | Record<string, unknown> | null } | null;
};

const isFor = (paymentId: string) => (p: AnyPayment) =>
  p.payment_session?.metadata?.late_for === paymentId;

/** What came in later for this closed payment, whole taka. */
export const cameLater = (payments: AnyPayment[], paymentId: string) =>
  Math.round(
    payments
      .filter(isFor(paymentId))
      .flatMap((p) => p.captures ?? [])
      .reduce((sum, c) => sum + Number(c.amount), 0),
  );

/** All the cash recorded on the order, whole taka. */
export const recordedCash = (payments: AnyPayment[]) =>
  Math.round(
    payments
      .filter((p) => BY_HAND.includes(p.provider_id!))
      .flatMap((p) => p.captures ?? [])
      .reduce((sum, c) => sum + Number(c.amount), 0),
  );

const paymentsOf = (cash: Cash) =>
  (cash.order.payment_collections ?? []).flatMap((c) => c.payments ?? []);

/**
 * Records `amount` of the `missing` money the page showed. `recorded`: the order's cash the page knew,
 * so the same money is not recorded here too when "Cash received" did it. `changed`, with nothing
 * recorded: one of them is not that any more, a repeat, or more than is missing. `look_first`: the order's balance lacks
 * recorded money that people look at first. The caller holds the order's lock. Never refunds: when the
 * customer has now paid more than the order costs, the Owner decides.
 */
export async function recordLateCash(
  container: MedusaContainer,
  orderId: string,
  {
    payment_id,
    amount,
    missing,
    recorded,
  }: { payment_id: string; amount: number; missing: number; recorded: number },
  actor: AuditActor,
): Promise<"recorded" | "changed" | "look_first"> {
  if ((await bookCaptures(container, orderId, actor)).unclear) return "look_first";
  const payments = container.resolve(Modules.PAYMENT);
  let before = await readCash(container, orderId);
  const less = before && paymentsOf(before).find((p) => p.id === payment_id && p.canceled_at);
  const note = less?.payment_session?.metadata?.paid_less as PaidLess | undefined;
  if (!before || !less || !note) return "changed";
  const later = cameLater(paymentsOf(before), payment_id);
  if (recorded !== recordedCash(paymentsOf(before))) return "changed";
  if (missing !== note.to_collect - note.paid - later || amount > missing) return "changed";

  // Left open by a try that stopped before the money was recorded.
  const unfinished = before.open.filter(isFor(payment_id));
  if (unfinished.length) {
    await closePayments(payments, unfinished);
    before = (await readCash(container, orderId))!;
  }
  let collection: string | undefined;
  try {
    const { result } = await createOrderPaymentCollectionWorkflow(container).run({
      input: { order_id: orderId, amount },
    });
    collection = result[0]!.id;
    await openByHand(payments, collection, {
      provider_id: less.provider_id,
      amount,
      currency_code: before.order.currency_code,
      metadata: { late_for: payment_id },
    });
    const opened = (await readCash(container, orderId))!.open.find(isFor(payment_id))!;
    await captureCash(container, orderId, { payment_id: opened.id, amount }, actor);
  } catch (err) {
    const now = (await readCash(container, orderId))!;
    const made = paymentsOf(now).filter((p) => p.payment_collection_id === collection);
    if (!made.some((p) => p.captures?.length)) {
      // No money was saved: nothing may stay that "Mark as paid" or staff could record.
      await closePayments(payments, now.open.filter(isFor(payment_id)));
      if (collection && !made.length) {
        const status = PaymentCollectionStatus.CANCELED;
        await payments.updatePaymentCollections(collection, { status });
      }
      if (err instanceof LookFirstError) return "look_first";
      throw err;
    }
    // The money was saved, and only looking at it afterwards failed (`captureCash`): it is recorded.
    await bookCaptures(container, orderId, actor).catch(() => undefined);
  }
  await recordAuditWithRetry(container, {
    actor,
    action: "payment.late_cash_received",
    entity_type: "order",
    entity_id: orderId,
    before: { to_collect: note.to_collect, received: note.paid + later },
    after: { late: amount, received: note.paid + later + amount },
  });
  // The order may owe money for a later change: its open payment follows what is owed now.
  await keepCashOpen(container, orderId, before, actor);
  return "recorded";
}
