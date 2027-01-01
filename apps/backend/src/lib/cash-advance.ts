import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { auditActor } from "./audit/actor";
import { formatPrice } from "./email/format";
import { type AuditActor, recordAuditWithRetry } from "./audit/record";
import { bookCaptures, captureCash, LOOK_FIRST } from "./capture-cash";
import {
  BY_HAND,
  type Cash,
  CASH_CHANGED,
  cashOutBefore,
  openExactly,
  openWhatIsOwed,
  readCash,
  recordDueChanged,
  recordNotOpened,
  refuse,
} from "./cash-payment";
import { cashOut } from "./cash-out";
import {
  broughtCash,
  canHoldCash,
  cashOnItsWay,
  deliveredCash,
  deliveryToCome,
  sentCod,
  stillToDeliver,
} from "./courier-api/booking";
import { openAmount } from "./open-amount";
import { COD_PROVIDER, SHOWROOM_PROVIDER } from "./seed-store";

// Money on a cash on delivery order before its delivery (issue 1921): only an advance that staff
// record on purpose. Medusa's own buttons would mark an order paid that nobody paid.

/**
 * When the customer got the parcel that brings the cash; null = not yet. A delivered parcel that was
 * sent to collect nothing counts only once no other parcel is on its way, and not while the products of
 * the one with the cash, which was cancelled, came back or is lost, are still to be packed again (issue
 * 1965).
 */
export function deliveredAt({ order }: Cash): number | null {
  const parcels = (order.fulfillments ?? []).filter((f) => !f.canceled_at && canHoldCash(order, f));
  const done = parcels.filter((f) => f.delivered_at);
  const withCash = done.filter((f) => sentCod(f) !== 0);
  const cashToCome =
    deliveryToCome(order) &&
    (order.fulfillments ?? []).some(
      (f) => f.canceled_at && sentCod(f) !== 0 && canHoldCash(order, f),
    );
  const all = done.length === parcels.length && !cashToCome;
  const counted = withCash.length ? withCash : all ? done : [];
  return counted.length
    ? Math.min(...counted.map((f) => +new Date(f.delivered_at as string)))
    : null;
}

/**
 * What is open on this cash on delivery order is money of a parcel that is not delivered yet: none was
 * delivered, or all that the delivered ones brought is recorded, as after an exchange for a dearer
 * product (issue 2100). The one rule for the order page, "Cash received", Medusa's own buttons and the
 * advance. The open payment itself knows it too (`cashOut`), also when no amount was saved for a parcel.
 */
export function isToCome(cash: Cash): boolean {
  const { order, provider, open } = cash;
  if (provider !== COD_PROVIDER) return false;
  if (deliveredAt(cash) === null || deliveredCash(order) === 0) return true;
  return open.length === 1 && cashOut(order, open[0]!) === 0 && stillToDeliver(order);
}

/** The money of a cash on delivery order (`readCash`) that is still to come; null for any other. */
async function beforeDelivery(container: MedusaContainer, orderId: string): Promise<Cash | null> {
  const cash = await readCash(container, orderId);
  return cash && isToCome(cash) ? cash : null;
}

const NOT_DELIVERED =
  "Nothing was recorded: the parcel this money is for is not delivered yet. If the customer paid before the delivery, use “Record an advance” under “Order handling” on this page. If the money is collected at the delivery, use “Cash received” after the delivery. / " +
  "কিছু রেকর্ড হয়নি: যে পার্সেলের জন্য এই টাকা, সেটি এখনো ডেলিভারি হয়নি। গ্রাহক ডেলিভারির আগে টাকা দিয়ে থাকলে এই পেজের “অর্ডার হ্যান্ডলিং” অংশে “অগ্রিম রেকর্ড করুন” ব্যবহার করুন। টাকা ডেলিভারির সময় নেওয়া হলে ডেলিভারির পরে “ক্যাশ পেয়েছি” ব্যবহার করুন।";

/** Why nothing is recorded as received yet (`isToCome`), and what staff can do instead. */
export const notDelivered = (cash: Cash) => ({
  code: "not_delivered",
  message: noAdvance(cash)?.message ?? NOT_DELIVERED,
});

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
  const { code, message } = notDelivered(cash);
  refuse(res, code, message);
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

/** An open showroom payment beside the cash one: no online payment, and nothing arrives by itself. */
const SHOWROOM_OPEN =
  "Nothing was recorded: this order has two open ways to pay, cash on delivery and payment at the showroom. So the cash to collect is not certain. Ask the Owner which of the two is right. / " +
  "কিছু রেকর্ড হয়নি: এই অর্ডারে টাকা দেওয়ার দুটি উপায়ই খোলা আছে, ক্যাশ অন ডেলিভারি ও শোরুমে পেমেন্ট। তাই কত ক্যাশ নিতে হবে তা নিশ্চিত নয়। কোনটি ঠিক, মালিককে জিজ্ঞেস করুন।";

const ONLINE_REFUNDED =
  "Nothing was recorded: some or all of the online payment was given back, so it is not certain how much the customer still has to pay. Ask the Owner. / " +
  "কিছু রেকর্ড হয়নি: অনলাইন পেমেন্টের কিছু বা পুরো টাকা ফেরত দেওয়া হয়েছে, তাই গ্রাহকের আর কত টাকা দিতে হবে তা নিশ্চিত নয়। মালিককে জিজ্ঞেস করুন।";

const paymentsOf = ({ order }: Cash) =>
  (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);

/** The parcel says "Check" then: a refund does not say whether the customer still owes that money. */
const onlineRefunded = (cash: Cash) =>
  paymentsOf(cash).some((p) => !BY_HAND.includes(p.provider_id) && !!p.refunds?.length);

/** Why the cash to collect is not certain; null when it is. */
export function unsureText(cash: Cash): string | null {
  if (!cash.unsure) return null;
  const showroom = paymentsOf(cash).some(
    (p) => p.provider_id === SHOWROOM_PROVIDER && !p.captured_at && !p.canceled_at,
  );
  return showroom && cash.provider !== SHOWROOM_PROVIDER ? SHOWROOM_OPEN : ONLINE_UNSURE;
}

/** Names the button of the order's card, as in order-helper.tsx (`CASH_TEXT`). */
const recordOnCard = ({ provider }: Cash) => {
  const [en, bn] =
    provider === SHOWROOM_PROVIDER
      ? ["Payment received", "পেমেন্ট পেয়েছি"]
      : ["Cash received", "ক্যাশ পেয়েছি"];
  return (
    `Nothing was recorded: the amount here is not what is still to pay. Load this page again and use “${en}” under “Order handling”: it has the right amount. No such button? Then nothing is left to pay, or the amount is not certain: ask the Owner before you record anything. / ` +
    `কিছু রেকর্ড হয়নি: এখানকার টাকার অঙ্ক বাকি টাকার সমান নয়। পেজটি আবার লোড করুন, তারপর “অর্ডার হ্যান্ডলিং” অংশের “${bn}” ব্যবহার করুন: সেখানে সঠিক অঙ্ক আছে। বাটনটি নেই? তাহলে আর কোনো টাকা বাকি নেই, অথবা অঙ্কটি নিশ্চিত নয়: কিছু রেকর্ড করার আগে মালিককে জিজ্ঞেস করুন।`
  );
};

/**
 * After `refuseBeforeDelivery` on Medusa's "Mark as paid", which records the collection's stored amount
 * whatever is owed: only when that is exactly what is owed and nothing else is open. Else the open
 * payment is made what is owed, and staff record it on the order's card.
 */
export async function refuseOtherAmount(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const orderId = res.locals.lockedOrderId as string | undefined;
  const cash = orderId ? await readCash(req.scope, orderId) : null;
  if (!orderId || !cash) return next();
  const unsure = unsureText(cash);
  if (unsure) return refuse(res, "online_unsure", unsure);
  const asked = cash.order.payment_collections?.find((c) => c.id === req.params.id);
  const owed = Math.round(cash.owed);
  if (!cash.open.length && owed > 0 && Math.round(Number(asked?.amount)) === owed) return next();
  await openWhatIsOwed(req.scope, orderId, auditActor(req));
  refuse(res, "cash_changed", recordOnCard(cash));
}

/** Why no advance can be recorded on an order that is not delivered; null when one can. */
function noAdvance(cash: Cash): { code: string; message: string } | null {
  if (cashOnItsWay(cash.order)) {
    const out = cashOutBefore(cash);
    return { code: "parcel_sent", message: alreadySent(out === null ? null : Math.round(out)) };
  }
  const unsure = unsureText(cash);
  if (unsure) return { code: "online_unsure", message: unsure };
  if (onlineRefunded(cash)) return { code: "online_refunded", message: ONLINE_REFUNDED };
  return Math.round(cash.owed) > 0 ? null : { code: "cash_changed", message: CASH_CHANGED };
}

type Booked = { amount: unknown; created_at?: string | Date };

/**
 * For the card on the order page, of a cash on delivery order; null for any other:
 * - `received`: what was recorded before the delivery, less what was refunded before it. For a parcel
 *   still to come after a first one: all but what the delivered ones brought.
 * - `open`: what is still to pay; not certain when `refunded`: online money was given back.
 * - `packed`: the label of a parcel not delivered yet may show an older amount.
 * - `can`: an advance can be recorded now: not delivered, and nothing in `noAdvance`.
 */
export async function advanceState(container: MedusaContainer, orderId: string) {
  const cash = await readCash(container, orderId);
  if (cash?.provider !== COD_PROVIDER) return null;
  const { order } = cash;
  const toCome = isToCome(cash);
  const brought = toCome ? broughtCash(order) : null;
  const delivered = brought === null ? deliveredAt(cash) : null;
  const before = (rows?: Booked[] | null) =>
    (rows ?? [])
      .filter((r) => +new Date(r.created_at!) < (delivered ?? Infinity))
      .reduce((n, r) => n + Number(r.amount), 0);
  const received = paymentsOf(cash).reduce(
    (n, p) => n + before(p.captures as Booked[]) - before(p.refunds as Booked[]),
    0,
  );
  return {
    open: Math.round(cash.owed),
    refunded: onlineRefunded(cash),
    received: Math.max(0, Math.round(received - (brought ?? 0))),
    packed: (order.fulfillments ?? []).some((f) => !f.canceled_at && !f.delivered_at),
    delivered: !toCome,
    can: toCome && !noAdvance(cash),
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
  if ((await bookCaptures(container, orderId, actor)).unclear) {
    return { code: "look_first", message: LOOK_FIRST };
  }
  const cash = await beforeDelivery(container, orderId);
  if (!cash) return changed;
  const no = noAdvance(cash);
  if (no) return no;
  const owed = Math.round(cash.owed);
  if (open !== owed || amount > owed) return changed;
  const opened = await openExactly(container, orderId, 0).catch(async (err) => {
    await recordNotOpened(container, orderId, cash, actor);
    throw err;
  });
  // The amount that a parcel left with must stay known: it may be delivered after all.
  if (opened && Math.round(opened.openTotal) !== Math.round(cash.openTotal)) {
    await recordDueChanged(container, orderId, cash, opened, actor);
  }
  const payment = opened?.open[0];
  if (!payment) return changed;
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
  return null;
}
