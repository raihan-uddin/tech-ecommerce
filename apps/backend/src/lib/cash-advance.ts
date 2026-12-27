import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { formatPrice } from "./email/format";
import { type AuditActor, recordAuditWithRetry } from "./audit/record";
import { bookCaptures, captureCash, LOOK_FIRST } from "./capture-cash";
import { BY_HAND, type Cash, cashOutBefore, openExactly, readCash } from "./cash-payment";
import { canHoldCash, cashMayBeOut, deliveryToCome, sentCod } from "./courier-api/booking";
import { openAmount } from "./open-amount";
import { didNotArrive } from "./parcel-state";
import { COD_PROVIDER } from "./seed-store";

// Money on a cash on delivery order before its delivery (issue 1921): only an advance that staff
// record on purpose. Medusa's own buttons would mark an order paid that nobody paid.

/**
 * When the customer got the parcel that brings the cash; null = not yet. A delivered parcel that was
 * sent to collect nothing counts only once no other parcel is on its way, and not while the products of
 * the one with the cash, which came back or is lost, are still to be packed again (issue 1965).
 */
export function deliveredAt({ order }: Cash): number | null {
  const parcels = (order.fulfillments ?? []).filter((f) => !f.canceled_at && canHoldCash(order, f));
  const done = parcels.filter((f) => f.delivered_at);
  const withCash = done.filter((f) => sentCod(f) !== 0);
  const cashToCome =
    deliveryToCome(order) &&
    (order.fulfillments ?? []).some((f) => didNotArrive(f) && sentCod(f) !== 0);
  const all = done.length === parcels.length && !cashToCome;
  const counted = withCash.length ? withCash : all ? done : [];
  return counted.length
    ? Math.min(...counted.map((f) => +new Date(f.delivered_at as string)))
    : null;
}

/**
 * The money of a cash on delivery order that is not delivered; null for any other order. Also when a
 * payment of another method stands beside the cash one.
 */
async function beforeDelivery(container: MedusaContainer, orderId: string): Promise<Cash | null> {
  const cash = await readCash(container, orderId, true);
  return cash?.provider === COD_PROVIDER && deliveredAt(cash) === null ? cash : null;
}

/** Beside another method nothing is opened or closed: the one open cash payment, if it fits. */
const readyBeside = ({ open, owed }: Cash) =>
  open.length === 1 && Math.round(openAmount(open[0]!)) === Math.round(owed) ? open[0] : undefined;

const NOT_DELIVERED =
  "Nothing was recorded: this order is not delivered yet. If the customer paid before the delivery, use “Record an advance” under “Order handling” on this page. If the money is collected at the delivery, use “Cash received” after the delivery. / " +
  "কিছু রেকর্ড হয়নি: অর্ডারটি এখনো ডেলিভারি হয়নি। গ্রাহক ডেলিভারির আগে টাকা দিয়ে থাকলে এই পেজের “অর্ডার হ্যান্ডলিং” অংশে “অগ্রিম রেকর্ড করুন” ব্যবহার করুন। টাকা ডেলিভারির সময় নেওয়া হলে ডেলিভারির পরে “ক্যাশ পেয়েছি” ব্যবহার করুন।";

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

type Booked = { amount: unknown; created_at?: string | Date };

/**
 * For the card on the order page, of a cash on delivery order; null for any other:
 * - `received`: what was recorded before the delivery, less what was refunded before it.
 * - `open`: what is still to pay. `packed`: a label may show an older amount.
 * - `can`: an advance can be recorded: not delivered, and no parcel left (or may have) with the cash.
 */
export async function advanceState(container: MedusaContainer, orderId: string) {
  const cash = await readCash(container, orderId, true);
  if (cash?.provider !== COD_PROVIDER) return null;
  const { order } = cash;
  const delivered = deliveredAt(cash);
  const before = (rows?: Booked[] | null) =>
    (rows ?? [])
      .filter((r) => +new Date(r.created_at!) < (delivered ?? Infinity))
      .reduce((n, r) => n + Number(r.amount), 0);
  const payments = (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);
  return {
    open: Math.round(cash.owed),
    received: Math.round(
      payments.reduce(
        (n, p) => n + before(p.captures as Booked[]) - before(p.refunds as Booked[]),
        0,
      ),
    ),
    packed: (order.fulfillments ?? []).some((f) => !f.canceled_at),
    delivered: delivered !== null,
    can: delivered === null && !cashMayBeOut(order) && (!cash.mixed || !!readyBeside(cash)),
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
): Promise<"recorded" | "changed" | { sent: string } | { look: string }> {
  if ((await bookCaptures(container, orderId, actor)).unclear) return { look: LOOK_FIRST };
  const cash = await beforeDelivery(container, orderId);
  if (!cash) return "changed";
  if (cashMayBeOut(cash.order)) {
    const out = cashOutBefore(cash);
    return { sent: alreadySent(out === null ? null : Math.round(out)) };
  }
  const owed = Math.round(cash.owed);
  if (open !== owed || amount > owed) return "changed";
  const payment = cash.mixed
    ? readyBeside(cash)
    : (await openExactly(container, orderId, 0))?.open[0];
  if (!payment) return "changed";
  const money = {
    payment_id: payment.id,
    amount: amount === owed ? openAmount(payment) : amount,
  };
  await captureCash(container, orderId, money, actor);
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
