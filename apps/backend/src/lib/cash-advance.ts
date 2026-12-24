import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { capturePaymentWorkflow } from "@medusajs/medusa/core-flows";
import { formatPrice } from "./email/format";
import { type AuditActor, recordAuditWithRetry } from "./audit/record";
import { openAmount } from "./cash-out";
import { type Cash, cashOutBefore, openExactly, readCash } from "./cash-payment";
import { canHoldCash, cashMayBeOut } from "./courier-api/booking";
import { COD_PROVIDER } from "./seed-store";

// Money on a cash on delivery order before its delivery (issue 1921): only an advance that staff
// record on purpose. Medusa's own buttons would mark an order paid that nobody paid.

/** A parcel that can hold the cash was handed to the customer. */
const isDelivered = ({ order }: Cash) =>
  (order.fulfillments ?? []).some(
    (f) => !!f.delivered_at && !f.canceled_at && canHoldCash(order, f),
  );

/** The money of a cash on delivery order that is not delivered; null for any other order. */
async function beforeDelivery(container: MedusaContainer, orderId: string): Promise<Cash | null> {
  const cash = await readCash(container, orderId);
  return cash?.provider === COD_PROVIDER && !isDelivered(cash) ? cash : null;
}

const NOT_DELIVERED =
  "Nothing was recorded: this order is not delivered yet. If the customer paid before the delivery, use “Record an advance” under “Order handling” on this page. If the money is collected at the delivery, use “Cash received” after the delivery. / " +
  "কিছু রেকর্ড হয়নি: অর্ডারটি এখনো ডেলিভারি হয়নি। গ্রাহক ডেলিভারির আগে টাকা দিয়ে থাকলে এই পেজের “অর্ডার হ্যান্ডলিং” অংশে “অগ্রিম রেকর্ড করুন” ব্যবহার করুন। টাকা ডেলিভারির সময় নেওয়া হলে ডেলিভারির পরে “ক্যাশ পেয়েছি” ব্যবহার করুন।";

/**
 * After `holdOrderLock` on Medusa's "Capture payment" and "Mark as paid": 409 for a cash on delivery
 * order that is not delivered, whatever the amount (Medusa sends the full one). Also for an order
 * that an edit left without its payment before issue 1845.
 */
export async function refuseBeforeDelivery(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const orderId = res.locals.lockedOrderId as string | undefined;
  if (!orderId || !(await beforeDelivery(req.scope, orderId))) return next();
  res.status(409).json({ type: "not_allowed", code: "not_delivered", message: NOT_DELIVERED });
}

/** `amount` null = our records do not say what the parcel collects. */
const alreadySent = (amount: number | null) => {
  const taka = amount === null ? null : formatPrice(amount);
  return (
    `Nothing was recorded. The parcel is already sent or booked with a courier${taka ? `, with ${taka} to collect` : ""}. If less should be collected, call the courier or the person who delivers it. After the delivery, when the shop has all the money, record it with “Cash received”. / ` +
    `কিছু রেকর্ড হয়নি। পার্সেলটি আগেই পাঠানো হয়েছে বা কুরিয়ারে বুক করা হয়েছে${taka ? `, নেওয়ার কথা ${taka}` : ""}। কম টাকা নিতে হলে কুরিয়ারকে বা যিনি ডেলিভারি দিচ্ছেন তাঁকে কল করুন। ডেলিভারির পরে পুরো টাকা দোকানে পৌঁছালে “ক্যাশ পেয়েছি” দিয়ে রেকর্ড করুন।`
  );
};

/**
 * For the card on the order page: what is still `open`, what was `received` as an advance, and
 * whether something is `packed` (its label may show the old amount). null = no advance here: another
 * kind of order, delivered, or a parcel left (or may have) with the cash to collect.
 */
export async function advanceState(container: MedusaContainer, orderId: string) {
  const cash = await beforeDelivery(container, orderId);
  if (!cash || cashMayBeOut(cash.order)) return null;
  const sum = (rows?: { amount: unknown }[] | null) =>
    (rows ?? []).reduce((n, r) => n + Number(r.amount), 0);
  const payments = (cash.order.payment_collections ?? []).flatMap((c) => c.payments ?? []);
  return {
    open: Math.round(cash.owed),
    received: Math.round(payments.reduce((n, p) => n + sum(p.captures) - sum(p.refunds), 0)),
    packed: (cash.order.fulfillments ?? []).some((f) => !f.canceled_at),
  };
}

/**
 * Records an advance of `amount`, whole taka. `open` = what the page showed as still open: when that
 * changed, or on a repeat, nothing is recorded. The caller holds the order's lock. An order that an
 * edit left without its payment (before issue 1845) gets it back first. Never refunds.
 */
export async function recordAdvance(
  container: MedusaContainer,
  orderId: string,
  { amount, open }: { amount: number; open: number },
  actor: AuditActor,
): Promise<"recorded" | "changed" | { sent: string }> {
  const cash = await beforeDelivery(container, orderId);
  if (!cash) return "changed";
  if (cashMayBeOut(cash.order)) {
    const out = cashOutBefore(cash);
    return { sent: alreadySent(out === null ? null : Math.round(out)) };
  }
  const owed = Math.round(cash.owed);
  if (open !== owed || amount > owed) return "changed";
  const payment = (await openExactly(container, orderId, 0))?.open[0];
  if (!payment) return "changed";
  await capturePaymentWorkflow(container).run({
    input: {
      payment_id: payment.id,
      amount: amount === owed ? openAmount(payment) : amount,
      ...(actor.user_id && { captured_by: actor.user_id }),
    },
  });
  await recordAuditWithRetry(container, {
    actor,
    action: "payment.advance_received",
    entity_type: "order",
    entity_id: orderId,
    before: { owed },
    after: { advance: amount, owed: owed - amount },
  });
  return "recorded";
}
