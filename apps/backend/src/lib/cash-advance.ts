import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { capturePaymentWorkflow } from "@medusajs/medusa/core-flows";
import { formatPrice } from "./email/format";
import { type AuditActor, recordAuditWithRetry } from "./audit/record";
import {
  BY_HAND,
  type Cash,
  CASH_CHANGED,
  cashOutBefore,
  openExactly,
  readCash,
} from "./cash-payment";
import {
  canHoldCash,
  cashOnItsWay,
  deliveredCash,
  recordedAhead,
  sentCod,
} from "./courier-api/booking";
import { openAmount } from "./open-amount";
import { COD_PROVIDER } from "./seed-store";

// Money on a cash on delivery order before its delivery (issue 1921): only an advance that staff
// record on purpose. Medusa's own buttons would mark an order paid that nobody paid.

/**
 * When the customer got the parcel that brings the cash; null = not yet. A delivered parcel that was
 * sent to collect nothing counts only once no other parcel is on its way. Also "not yet" when all that
 * the delivered parcels brought is recorded and what is open is for one still to come (issue 2100).
 */
function deliveredAt({ order }: Cash): number | null {
  if (deliveredCash(order) === 0) return null;
  const parcels = (order.fulfillments ?? []).filter((f) => !f.canceled_at && canHoldCash(order, f));
  const done = parcels.filter((f) => f.delivered_at);
  const withCash = done.filter((f) => sentCod(f) !== 0);
  const counted = withCash.length ? withCash : done.length === parcels.length ? done : [];
  return counted.length
    ? Math.min(...counted.map((f) => +new Date(f.delivered_at as string)))
    : null;
}

/** The money of a cash on delivery order (`readCash`) that is not delivered; null for any other. */
async function beforeDelivery(container: MedusaContainer, orderId: string): Promise<Cash | null> {
  const cash = await readCash(container, orderId);
  return cash?.provider === COD_PROVIDER && deliveredAt(cash) === null ? cash : null;
}

const NOT_DELIVERED =
  "Nothing was recorded: the parcel this money is for is not delivered yet. If the customer paid before the delivery, use “Record an advance” under “Order handling” on this page. If the money is collected at the delivery, use “Cash received” after the delivery. / " +
  "কিছু রেকর্ড হয়নি: যে পার্সেলের জন্য এই টাকা, সেটি এখনো ডেলিভারি হয়নি। গ্রাহক ডেলিভারির আগে টাকা দিয়ে থাকলে এই পেজের “অর্ডার হ্যান্ডলিং” অংশে “অগ্রিম রেকর্ড করুন” ব্যবহার করুন। টাকা ডেলিভারির সময় নেওয়া হলে ডেলিভারির পরে “ক্যাশ পেয়েছি” ব্যবহার করুন।";

/**
 * After `holdOrderLock` on Medusa's "Capture payment" and "Mark as paid": 409 for a cash on delivery
 * order that is not delivered, whatever the amount (Medusa sends the full one). Also for an order
 * that an edit left without its payment before issue 1845. A gateway's own payment is not cash.
 */
export async function refuseBeforeDelivery(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const orderId = res.locals.lockedOrderId as string | undefined;
  const cash = orderId ? await beforeDelivery(req.scope, orderId) : null;
  const asked = (cash?.order.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .find((p) => p.id === req.params.id);
  if (!cash || (asked && !BY_HAND.includes(asked.provider_id))) return next();
  const message = noAdvance(cash)?.message ?? NOT_DELIVERED;
  res.status(409).json({ type: "not_allowed", code: "not_delivered", message });
}

/** `amount` null = our records do not say what the parcel collects. */
const alreadySent = (amount: number | null) => {
  const taka = amount === null ? null : formatPrice(amount);
  return (
    `Nothing was recorded. The parcel is already sent or booked with a courier${taka ? `, with ${taka} to collect` : ""}. If less should be collected, call the courier or the person who delivers it. After the delivery, when the shop has all the money, record it with “Cash received”. / ` +
    `কিছু রেকর্ড হয়নি। পার্সেলটি আগেই পাঠানো হয়েছে বা কুরিয়ারে বুক করা হয়েছে${taka ? `, নেওয়ার কথা ${taka}` : ""}। কম টাকা নিতে হলে কুরিয়ারকে বা যিনি ডেলিভারি দিচ্ছেন তাঁকে কল করুন। ডেলিভারির পরে পুরো টাকা দোকানে পৌঁছালে “ক্যাশ পেয়েছি” দিয়ে রেকর্ড করুন।`
  );
};

/** Nothing in admin ends such a payment, and nothing asks for its result again by itself. */
const ONLINE_UNSURE =
  "Nothing was recorded: an online payment for this order was started, but it is not known yet if the money arrived. So the cash to collect is not certain either. Look in the payment company's merchant panel, or ask the Owner to look. This works again once the shop knows the result of that payment. Is the result clear there, but this message stays? Tell our support. / " +
  "কিছু রেকর্ড হয়নি: এই অর্ডারের একটি অনলাইন পেমেন্ট শুরু হয়েছিল, কিন্তু টাকা এসেছে কি না এখনো জানা যায়নি। তাই কত ক্যাশ নিতে হবে, তাও নিশ্চিত নয়। পেমেন্ট কোম্পানির মার্চেন্ট প্যানেলে দেখুন, অথবা মালিককে দেখতে বলুন। শপ ওই পেমেন্টের ফলাফল জানার পরে এখানে আবার রেকর্ড করা যাবে। সেখানে ফলাফল পরিষ্কার, কিন্তু এই মেসেজ থেকেই যাচ্ছে? আমাদের সাপোর্টকে জানান।";

/** Why no advance can be recorded on an order that is not delivered; null when one can. */
function noAdvance(cash: Cash): { code: string; message: string } | null {
  if (cashOnItsWay(cash.order)) {
    const out = cashOutBefore(cash);
    return { code: "parcel_sent", message: alreadySent(out === null ? null : Math.round(out)) };
  }
  if (cash.unsure) return { code: "online_unsure", message: ONLINE_UNSURE };
  return Math.round(cash.owed) > 0 ? null : { code: "cash_changed", message: CASH_CHANGED };
}

type Booked = { amount: unknown; created_at?: string | Date };

/**
 * For the card on the order page, of a cash on delivery order; null for any other:
 * - `received`: what was recorded before the delivery, less what was refunded before it.
 * - `open`: what is still to pay. `packed`: the label of a parcel not delivered yet may show
 *   an older amount.
 * - `can`: an advance can be recorded now: not delivered, and nothing in `noAdvance`.
 */
export async function advanceState(container: MedusaContainer, orderId: string) {
  const cash = await readCash(container, orderId);
  if (cash?.provider !== COD_PROVIDER) return null;
  const { order } = cash;
  const delivered = deliveredAt(cash);
  const before = (rows?: Booked[] | null) =>
    (rows ?? [])
      .filter((r) => +new Date(r.created_at!) < (delivered ?? Infinity))
      .reduce((n, r) => n + Number(r.amount), 0);
  const payments = (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);
  const recorded = payments.reduce(
    (n, p) => n + before(p.captures as Booked[]) - before(p.refunds as Booked[]),
    0,
  );
  return {
    open: Math.round(cash.owed),
    received: Math.round(delivered === null ? recordedAhead(order, recorded) : recorded),
    packed: (order.fulfillments ?? []).some((f) => !f.canceled_at && !f.delivered_at),
    delivered: delivered !== null,
    can: delivered === null && !noAdvance(cash),
  };
}

/**
 * Records an advance of `amount`, whole taka. `open` = what the page showed as still open: when that
 * changed, or on a repeat, nothing is recorded. The caller holds the order's lock. First the open
 * cash payment is made exactly what is owed (`openExactly`). Never refunds. null = recorded.
 */
export async function recordAdvance(
  container: MedusaContainer,
  orderId: string,
  { amount, open }: { amount: number; open: number },
  actor: AuditActor,
): Promise<{ code: string; message: string } | null> {
  const changed = { code: "cash_changed", message: CASH_CHANGED };
  const cash = await beforeDelivery(container, orderId);
  if (!cash) return changed;
  const no = noAdvance(cash);
  if (no) return no;
  const owed = Math.round(cash.owed);
  if (open !== owed || amount > owed) return changed;
  const payment = (await openExactly(container, orderId, 0))?.open[0];
  if (!payment) return changed;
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
  return null;
}
