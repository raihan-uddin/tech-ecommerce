import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { IPaymentModuleService, MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  Modules,
  PaymentCollectionStatus,
  PaymentSessionStatus,
} from "@medusajs/framework/utils";
import {
  createOrderCreditLinesWorkflow,
  createOrderPaymentCollectionWorkflow,
} from "@medusajs/medusa/core-flows";
import { auditActor } from "./audit/actor";
import { AUDIT_LOG_MODULE } from "../modules/audit-log";
import type AuditLogModuleService from "../modules/audit-log/service";
import { type AuditActor, recordAuditWithRetry } from "./audit/record";
import { bookCaptures, captureCash, LOOK_FIRST } from "./capture-cash";
import { isToCome, notDelivered, unsureText } from "./cash-advance";
import { cashOut, cashOutOf, hasSavedOut, nextToRecord } from "./cash-out";
import { openAmount, type PaymentWithCash } from "./open-amount";
import {
  balanceOf,
  BY_HAND,
  cashMayBeOut,
  cashOnItsWay,
  cashParcels,
  inShop,
  type FulfilmentRow,
  otherMoneyUnsure,
  PARCEL_COD_FIELDS,
  type PackLine,
  type ReturnRow,
  sentCod,
} from "./courier-api/booking";
import { JOB_ALERT } from "./job-alerts";
import { COD_PROVIDER, SHOWROOM_PROVIDER } from "./seed-store";

// The open payment of a cash on delivery or showroom order (issues 1708, 1845). Design:
// docs/architecture/cod-open-payment.md.

export { BY_HAND };

/** Medusa asks the payment's provider for each change of a session: never a gateway from here. */
function assertByHand(provider_id: string) {
  if (!BY_HAND.includes(provider_id)) throw new Error(`${provider_id} is not paid by hand`);
}

type ClosedPayment = {
  provider_id: string;
  payment_session_id: string;
  amount: number;
  currency_code: string;
};

/**
 * A closed payment's session would still count in its collection's authorised amount. Without
 * `metadata` the session keeps its own.
 */
export async function closeSession(
  payments: IPaymentModuleService,
  p: ClosedPayment,
  metadata?: Record<string, unknown>,
) {
  assertByHand(p.provider_id);
  await payments.updatePaymentSession({
    id: p.payment_session_id,
    data: {},
    amount: p.amount,
    currency_code: p.currency_code,
    status: PaymentSessionStatus.CANCELED,
    ...(metadata && { metadata }),
  });
}

/**
 * Opens an uncaptured payment of `amount`: what is due now, which after an order change is not what
 * the closed one was for. The caller holds the order's lock, and tries again when this throws; then
 * it goes on with the session the first try made (`earlier`).
 */
export async function openByHand(
  payments: IPaymentModuleService,
  collectionId: string,
  input: {
    provider_id: string;
    amount: number;
    currency_code: string;
    metadata: Record<string, unknown>;
  },
  earlier?: { id: string },
) {
  assertByHand(input.provider_id);
  const session =
    earlier ?? (await payments.createPaymentSession(collectionId, { ...input, data: {} }));
  await payments.authorizePaymentSession(session.id, {});
}

type Payment = PaymentWithCash & {
  id: string;
  provider_id: string;
  payment_collection_id: string;
  payment_session_id: string;
  amount: number;
  currency_code: string;
  captured_at?: unknown;
  canceled_at?: unknown;
  refunds?: { amount: unknown }[] | null;
};

type Row = {
  id: string;
  status: string;
  is_draft_order: boolean;
  currency_code: string;
  summary?: { pending_difference?: unknown } | null;
  fulfillments?: FulfilmentRow[];
  items?: PackLine[];
  returns?: ReturnRow[] | null;
  version?: number;
  payment_collections?: {
    id: string;
    status: string;
    amount: unknown;
    payments?: Payment[];
    payment_sessions?: {
      id: string;
      provider_id: string;
      status: string;
      data?: Record<string, unknown> | null;
    }[];
  }[];
};

// Never `total` here: with it Medusa works `pending_difference` out anew and already takes an
// accepted return off, which the stored balance (all our screens read that) does when it arrives.
const FIELDS = [
  ...PARCEL_COD_FIELDS,
  "status",
  "is_draft_order",
  "currency_code",
  "payment_collections.id",
  "payment_collections.status",
  "payment_collections.amount",
  "payment_collections.payments.*",
  "payment_collections.payments.payment_session.metadata",
  "payment_collections.payments.captures.created_at",
  "payment_collections.payments.refunds.created_at",
];

/**
 * The money of an order paid by hand; null for any other. The one rule for what a cash on delivery
 * order is: it ever had a cash on delivery payment, also a cancelled one, and also with an online
 * payment beside it (or a showroom one, while the cash one is not cancelled). A showroom order is the same
 * with an online payment beside it. `open` is then the part paid by hand only, and `owed` what the order
 * owes after all money received. `unsure`: money of the other payment may still arrive, so no cash
 * payment is opened or closed.
 */
export async function readCash(container: MedusaContainer, orderId: string) {
  const { data } = await container
    .resolve(ContainerRegistrationKeys.QUERY)
    .graph({ entity: "order", fields: FIELDS, filters: { id: orderId } });
  const order = data[0] as unknown as Row | undefined;
  if (!order || order.is_draft_order || order.status === "canceled") return null;
  const all = (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);
  const cod = all.filter((p) => p.provider_id === COD_PROVIDER);
  const isCod =
    cod.some((p) => !p.canceled_at) ||
    (cod.length > 0 && all.every((p) => p.provider_id !== SHOWROOM_PROVIDER));
  const showroom = all.filter((p) => p.provider_id === SHOWROOM_PROVIDER);
  const payments = isCod ? cod : showroom.length && !cod.length ? showroom : all;
  const [provider, other] = new Set(payments.map((p) => p.provider_id));
  if (!provider || other || !BY_HAND.includes(provider)) return null;
  const open = payments.filter((p) => !p.canceled_at && !p.captured_at);
  return {
    order,
    provider,
    open,
    openTotal: open.reduce((sum, p) => sum + openAmount(p), 0),
    owed: Math.max(0, balanceOf(order)),
    unsure: otherMoneyUnsure(order, provider),
  };
}
export type Cash = NonNullable<Awaited<ReturnType<typeof readCash>>>;

const paymentsOf = (order: Row) =>
  (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);

/** An online payment was started, received or cancelled on this order paid by hand. */
export const besideOnline = ({ order }: Cash) =>
  [
    ...paymentsOf(order),
    ...(order.payment_collections ?? []).flatMap((c) => c.payment_sessions ?? []),
  ].some((p) => !BY_HAND.includes(p.provider_id));

const same = (a: number, b: number) => Math.round(a) === Math.round(b);

/** A parcel with cash is still on its way: nobody can say yet what the customer paid. */
const notAllIn = (cash: Cash) =>
  cashParcels(cash.order).some((f) => !f.delivered_at && !f.canceled_at);

/** More is open than the order owes: its total went down after a parcel left to collect more. */
export const wentDown = (cash: Cash) => Math.round(cash.openTotal) > Math.round(cash.owed);

/** On a closed cash payment's session: the time when an online payment was counted instead of its cash. */
export const CASH_SETTLED = "cash_settled_at";

/**
 * What the parcels delivered until then collected is answered: staff said that the customer paid less
 * (`paid_less`), or an online payment was counted instead (`CASH_SETTLED`). 0 = not answered.
 */
const settledAt = (cash: Cash) =>
  Math.max(
    0,
    ...paymentsOf(cash.order)
      .filter((p) => p.provider_id === cash.provider && p.canceled_at)
      .flatMap(({ payment_session }) => [
        (payment_session?.metadata?.paid_less as PaidLess | undefined)?.at,
        payment_session?.metadata?.[CASH_SETTLED],
      ])
      .map((at) => Date.parse(String(at)) || 0),
  );

/**
 * The cash that parcels are out with, or have brought in, and that is not recorded yet. Read before
 * the order changes: Medusa then lowers or raises what is owed, but the courier was told the amount
 * of before. null = our records do not say.
 */
export function cashOutBefore(cash: Cash): number | null {
  const parcels = cash.order.fulfillments ?? [];
  if (!cashMayBeOut(cash.order)) return 0;
  // All that the delivered parcels brought is recorded, and no other one is out (issue 2100).
  if (isToCome(cash) && !cashOnItsWay(cash.order)) return 0;
  const saved = cash.open.map((p) => cashOut(cash.order, p));
  if (saved.some((out) => out !== null)) {
    return saved.reduce<number>((sum, out) => sum + (out ?? 0), 0);
  }
  // Another parcel left since, or in its place: how the cash is split between them is not known, so
  // all of it stays open until staff say what came in.
  if (cash.open.some(hasSavedOut)) return cash.openTotal;
  if (same(cash.openTotal, cash.owed)) return cash.openTotal;
  // An order that an edit left without its payment: before issue 1845, or while online money was unsure.
  const settled = settledAt(cash);
  const unsettled = parcels.filter(
    (f) => !f.canceled_at && !(f.delivered_at && +new Date(f.delivered_at as string) <= settled),
  );
  if (!unsettled.length) return 0;
  const sent = unsettled.map((f) => sentCod(inShop(f)));
  if (sent.some((amount) => amount === null)) return null;
  const out = sent.reduce<number>((sum, amount) => sum + amount!, 0);
  // Online money that came since changes what is owed, not what the parcel left to collect.
  if (cash.open.length && same(out, cash.openTotal)) return out;
  const received = paymentsOf(cash.order).some(
    (p) => p.provider_id === cash.provider && p.captures?.length,
  );
  return received ? null : out;
}

/**
 * Staff said that the customer paid less than was to be collected (issue 1845). Kept on the closed
 * payment's session, which the customer's own order never shows, and read by the "Cash on delivery"
 * list (lib/cod-cash.ts): the difference may be missing money.
 */
export type PaidLess = {
  at: string;
  by: string | null;
  to_collect: number;
  paid: number;
  /** The delivery charge that the Owner gave up, and why (issue 1942). */
  given_up?: GivenUp;
};
export type GivenUp = { amount: number; note: string };

/**
 * Closes open payments; money received on one stays on it, and a collection that also holds another
 * payment with money is left as it is. `canceled_at` last: then it is closed. Not
 * `paid_less` on one that a stopped try to record later money left open (`late_for`, lib/late-cash.ts):
 * that money is missing on another payment already.
 */
export async function closePayments(
  payments: IPaymentModuleService,
  open: Payment[],
  paid_less?: PaidLess,
) {
  for (const p of open) {
    const was = p.payment_session?.metadata;
    await closeSession(payments, p, {
      ...was,
      ...(paid_less && !was?.late_for && { paid_less }),
    });
    const { payments: beside } = await payments.retrievePaymentCollection(p.payment_collection_id, {
      relations: ["payments", "payments.captures"],
    });
    if (!beside?.some((other) => other.id !== p.id && other.captures?.length)) {
      await payments.updatePaymentCollections(p.payment_collection_id, {
        status: p.captures?.length
          ? PaymentCollectionStatus.PARTIALLY_CAPTURED
          : PaymentCollectionStatus.CANCELED,
      });
    }
    await payments.cancelPayment(p.id);
  }
}

/** Left to be paid by Medusa's edit or return, or by a try that failed: no payment in it. */
const waitingOf = (order: Row) =>
  (order.payment_collections ?? []).filter(
    (c) => ["not_paid", "awaiting"].includes(c.status) && !c.payments?.length,
  );

/**
 * One open payment of exactly what is owed, or of `out` when that is more; none for 0. Opens the new
 * one before it closes the old one, so a failure never leaves the order without both. Reads the order
 * again, so a second try goes on where the first one stopped. Never captures and never refunds, and
 * never touches a payment of another method. null: nothing done, no cash order or `unsure`.
 */
export async function openExactly(
  container: MedusaContainer,
  orderId: string,
  out: number,
  paidLess?: PaidLess,
) {
  const cash = await readCash(container, orderId);
  if (!cash || cash.unsure) return null;
  const { order, provider, open, owed } = cash;
  const target = Math.max(owed, out);
  const due = Math.round(target) > 0;
  const payments = container.resolve(Modules.PAYMENT);
  const waiting = waitingOf(order);
  // A collection left to be paid beside the right payment is closed, or "Mark as paid" would offer it.
  const close = async (left: { id: string }[]) => {
    for (const { id } of left) {
      await payments.updatePaymentCollections(id, { status: PaymentCollectionStatus.CANCELED });
    }
  };
  if (same(cash.openTotal, target) && open.length === (due ? 1 : 0)) {
    if (!waiting.length) return cash;
    await close(waiting);
    return readCash(container, orderId);
  }

  const saved = cashMayBeOut(order) ? out : null;
  // Opened by an earlier try that could not close the old one.
  const ready = open.find((p) => same(openAmount(p), target) && cashOut(order, p) === saved);
  // Not one that an online payment was started in.
  let collectionId =
    due && !ready ? waiting.find((c) => !c.payment_sessions?.length)?.id : undefined;
  await close(waiting.filter((c) => c.id !== collectionId));
  if (due && !ready) {
    if (!collectionId) {
      const { result } = await createOrderPaymentCollectionWorkflow(container).run({
        input: { order_id: orderId, amount: target },
      });
      collectionId = result[0]!.id;
    }
    await payments.updatePaymentCollections(collectionId, { amount: target });
    await openByHand(payments, collectionId, {
      provider_id: provider,
      amount: target,
      currency_code: order.currency_code,
      metadata: saved === null ? {} : cashOutOf(order, saved),
    });
  }
  await closePayments(
    payments,
    open.filter((p) => p !== ready),
    paidLess,
  );
  return readCash(container, orderId);
}

/** After a replacement that failed: only the payment of before is open, so staff can choose again. */
async function keepOnly(container: MedusaContainer, orderId: string, paymentId: string) {
  const cash = await readCash(container, orderId);
  if (!cash?.open.some((p) => p.id === paymentId)) return;
  const payments = container.resolve(Modules.PAYMENT);
  await closePayments(
    payments,
    cash.open.filter((p) => p.id !== paymentId),
  );
  for (const c of waitingOf(cash.order)) {
    await payments.updatePaymentCollections(c.id, { status: PaymentCollectionStatus.CANCELED });
  }
}

const TRIES = 3;

/** The open amount changed: who, and what was owed and open before and after. */
export const recordDueChanged = (
  container: MedusaContainer,
  orderId: string,
  before: Cash,
  after: Cash,
  actor: AuditActor,
  more: Record<string, unknown> = {},
) =>
  recordAuditWithRetry(container, {
    actor,
    action: "payment.cash_due_changed",
    entity_type: "order",
    entity_id: orderId,
    before: { owed: before.owed, open: before.openTotal },
    after: { owed: after.owed, open: after.openTotal, ...more },
  });

/**
 * `openExactly` failed: the alert, and the amount of `before` in the log. Both payments may be open now,
 * and the next entry would start from their sum.
 */
export async function recordNotOpened(
  container: MedusaContainer,
  orderId: string,
  before: Cash,
  actor: AuditActor,
) {
  // log-alerts.sh emails this line: the record id only.
  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .error(`${JOB_ALERT} cash payment not opened after an order change: ids=${orderId}`);
  const left = await readCash(container, orderId).catch(() => null);
  if (left && !same(left.openTotal, before.openTotal)) {
    await recordDueChanged(container, orderId, before, left, actor, { failed: true });
  }
}

/**
 * After a change of the order: its open payment is what is still owed, or the cash a parcel already
 * left to collect when that is more (issue 1845). `before` = `readCash` before the change. Never
 * throws: Medusa's change is saved and cannot be undone from here. When it fails the owner gets an
 * email (infra/scripts/log-alerts.sh) and the order shows "Check". Inside a route, `keepCashOpenAfter`
 * calls it; other code calls it itself, under the order's lock (`withOrderMetadataLock`).
 */
export async function keepCashOpen(
  container: MedusaContainer,
  orderId: string,
  before: Cash,
  actor: AuditActor,
  out = cashOutBefore(before),
) {
  if (out === null) return;
  for (let tried = 1; ; tried++) {
    try {
      const after = await openExactly(container, orderId, out);
      if (!after) return;
      const canceled = new Set(
        (after.order.payment_collections ?? []).flatMap((c) =>
          c.status === "canceled" ? c.id : [],
        ),
      );
      const closed = waitingOf(before.order).filter((c) => canceled.has(c.id));
      if (same(after.openTotal, before.openTotal) && !closed.length) return;
      await recordDueChanged(container, orderId, before, after, actor, {
        ...(out > 0 && { cash_out: out }),
        ...(closed.length && { closed: closed.map((c) => Number(c.amount)) }),
      });
      return;
    } catch (err) {
      if (tried < TRIES) continue;
      const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
      await recordNotOpened(container, orderId, before, actor);
      logger.error(`[cash payment] ${orderId}: ${(err as Error).message}`);
      return;
    }
  }
}

/**
 * After `holdOrderLock`, on every route that changes what an order owes: `keepCashOpen` runs inside
 * the same lock, before the answer is sent. Also after a refusal or an error, as a change that
 * Medusa undid leaves the payment cancelled. Not when the order's balance lacks recorded cash and that
 * cannot be put right (`bookCaptures`): then no cash payment is opened, and the parcel says "Check".
 */
export async function keepCashOpenAfter(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const orderId = res.locals.lockedOrderId as string | undefined;
  if (!orderId) return next();
  const unclear = await bookCaptures(req.scope, orderId, auditActor(req)).then(
    (balance) => balance.unclear,
    () => true,
  );
  const before = unclear ? null : await readCash(req.scope, orderId);
  if (!before) return next();
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    res.json = json;
    void keepCashOpen(req.scope, orderId, before, auditActor(req)).finally(() => json(body));
    return res;
  }) as typeof res.json;
  next();
}

/**
 * The same without a change of the order: a payment of another method kept the cash payment closed, or
 * its money changed what is owed. Nothing while that money is unsure, or while our records do not say
 * what a parcel collects. The caller holds the order's lock.
 */
export async function openWhatIsOwed(
  container: MedusaContainer,
  orderId: string,
  actor: AuditActor,
) {
  const unclear = await bookCaptures(container, orderId, actor).then(
    (balance) => balance.unclear,
    () => true,
  );
  const cash = unclear ? null : await readCash(container, orderId);
  if (!cash || cash.unsure) return;
  await keepCashOpen(
    container,
    orderId,
    cash,
    actor,
    cashOutBefore(cash) ?? (cash.open.length ? null : 0),
  );
}

/** The page showed other amounts than there are now. */
export const CASH_CHANGED =
  "Nothing was recorded. The amounts of this order have changed, or the money is already recorded. Load this page again. / " +
  "কিছু রেকর্ড হয়নি। এই অর্ডারের টাকার অঙ্ক বদলেছে, অথবা টাকা আগেই রেকর্ড হয়েছে। পেজটি আবার লোড করুন।";

export const refuse = (res: MedusaResponse, code: string, message: string) =>
  void res.status(409).json({ type: "not_allowed", code, message });

/**
 * `POST /admin/payments/:id/capture`: only all that is open on the payment. A part of it pressed twice
 * would be recorded twice, so where the total changed after the parcel left, `recordCollected` records
 * the money; Medusa's own button asks for the whole payment there. When the total went down, all that
 * was to be collected leaves nothing open, so it can be recorded here too.
 */
export async function refuseMoreThanCollected(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const orderId = res.locals.lockedOrderId as string | undefined;
  const cash = orderId ? await readCash(req.scope, orderId) : null;
  const payment = cash?.open.find((p) => p.id === req.params.id);
  if (!cash || !payment) return next();
  // Not handed over yet, and online money came: the open payment is first made what is owed.
  if (
    besideOnline(cash) &&
    !cash.unsure &&
    !cashMayBeOut(cash.order) &&
    !same(cash.openTotal, cash.owed)
  ) {
    await openWhatIsOwed(req.scope, orderId!, auditActor(req));
    return refuse(res, "cash_changed", CASH_CHANGED);
  }
  const asked = (req.body as { amount?: unknown } | undefined)?.amount;
  const down = wentDown(cash);
  const record = nextToRecord(cash.order, payment);
  const amount = Math.round(down ? cash.openTotal : record.amount);
  if (down && same(Number(asked ?? payment.amount), amount) && !notAllIn(cash)) return next();
  if (!down && record.kind !== "first") {
    const whole = asked === undefined || same(Number(asked), amount);
    if (record.kind === "all" && whole) return next();
    return refuse(
      res,
      "collected_less",
      `Nothing was recorded. Use the button under “Order handling” on this page: it records the ${amount} taka still to be paid. / ` +
        `কিছু রেকর্ড হয়নি। এই পেজের “অর্ডার হ্যান্ডলিং” অংশের বাটনটি ব্যবহার করুন: এতে বাকি ${amount} টাকা রেকর্ড হবে।`,
    );
  }
  refuse(
    res,
    "collected_less",
    `Nothing was recorded. Use the button under “Order handling” on this page: it records ${amount} taka, the amount to collect when the parcel left.${down ? "" : " The total went up later."} / ` +
      `কিছু রেকর্ড হয়নি। এই পেজের “অর্ডার হ্যান্ডলিং” অংশের বাটনটি ব্যবহার করুন: এতে ${amount} টাকা রেকর্ড হবে, পার্সেল পাঠানোর সময় যা নেওয়ার কথা ছিল।${down ? "" : " মোট টাকা পরে বেড়েছে।"}`,
  );
}

/**
 * What is `open` on an order paid by hand, what it `owed` now and what to `record` next
 * (`nextToRecord`; `ahead` = nothing yet, what is open is for a parcel still to come, `isToCome`); null
 * for any other order, or when nothing is open. `waiting`: the total went down
 * and another parcel is still to come, so only the Owner may choose already (`parcel_lost`).
 * `on_its_way`: a parcel left with cash and is not delivered, so an advance is not possible any more.
 */
export async function openCash(container: MedusaContainer, orderId: string) {
  const cash = await readCash(container, orderId);
  if (!cash?.open.length) return null;
  const payment = cash.open[0]!;
  // More is open than owed while a parcel comes back: the next one collects only what is owed.
  const next = isToCome(cash)
    ? { kind: "ahead" as const, amount: Math.min(openAmount(payment), cash.owed) }
    : nextToRecord(cash.order, payment);
  return {
    open: Math.round(cash.openTotal),
    owed: Math.round(cash.owed),
    record: { kind: next.kind, amount: Math.round(next.amount) },
    waiting: wentDown(cash) && notAllIn(cash),
    on_its_way: cashOnItsWay(cash.order),
    give_up: await deliveryToGiveUp(container, cash),
  };
}

/**
 * The delivery charge that the Owner may give up (issue 1942), or null: a cash on delivery order that
 * was delivered, all its goods came back, nothing was ever paid, and no more than the delivery is
 * still owed. Not a general way to lower an order.
 */
async function deliveryToGiveUp(container: MedusaContainer, cash: Cash): Promise<number | null> {
  const { order, provider, open } = cash;
  const owed = Math.round(cash.owed);
  if (provider !== COD_PROVIDER || open.length !== 1 || owed <= 0 || !wentDown(cash)) return null;
  // `recordCollected` refuses then, after the credit line is written.
  if (isToCome(cash)) return null;
  if (!order.fulfillments?.some((f) => f.delivered_at && !f.canceled_at)) return null;
  const payments = (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);
  if (notAllIn(cash) || payments.some((p) => p.captures?.length)) return null;
  // Read on its own: next to a total, Medusa works out the balance anew (see FIELDS).
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "shipping_total",
      "items.quantity",
      "items.detail.return_received_quantity",
      "items.detail.return_dismissed_quantity",
    ],
    filters: { id: order.id },
  });
  const { shipping_total, items } = data[0] as unknown as {
    shipping_total: unknown;
    items: { quantity: unknown; detail: Record<string, unknown> }[];
  };
  const back = items.every(
    ({ quantity, detail }) =>
      Number(detail.return_received_quantity) + Number(detail.return_dismissed_quantity) >=
      Number(quantity),
  );
  return back && owed <= Math.round(Number(shipping_total)) ? owed : null;
}

/** `reference` of the credit line: staff only, the customer's order never shows it. */
export const GIVEN_UP = "delivery_given_up";
const GIVEN_UP_ACTION = `payment.${GIVEN_UP}`;

/**
 * What a stopped `giveUpDelivery` had given up: its credit line is on the order, but no closed payment
 * says so yet. The note comes from the activity log, where it is written before the credit line.
 */
async function unsavedGiveUp(
  container: MedusaContainer,
  { order }: Cash,
): Promise<GivenUp | undefined> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["credit_lines.amount", "credit_lines.reference"],
    filters: { id: order.id },
  });
  const lines = (
    data[0] as unknown as { credit_lines?: { amount: unknown; reference: string | null }[] }
  ).credit_lines;
  const line = lines?.find((l) => l.reference === GIVEN_UP);
  const saved = (order.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    // On one still open it is what the stopped try had begun to write.
    .filter((p) => p.canceled_at)
    .some((p) => (p.payment_session?.metadata?.paid_less as PaidLess | undefined)?.given_up);
  if (!line || saved) return undefined;
  const [entry] = await container
    .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
    .listAuditEntries(
      { action: GIVEN_UP_ACTION, entity_id: order.id },
      { order: { created_at: "DESC" }, take: 1 },
    );
  const note = (entry?.after as { note?: string } | null | undefined)?.note ?? "";
  return { amount: Math.round(Number(line.amount)), note };
}

/**
 * The Owner gives up the delivery charge of an order that brought nothing (issue 1942): `amount`, as
 * the page showed it in whole taka, becomes a credit line of exactly what is owed, so the order owes nothing, and its open payment closes as
 * with "paid nothing". The caller holds the order's lock. Another amount by now, or a second time, is
 * false: nothing is saved. When the server stops after the credit line, "Paid nothing" on the order
 * page does the rest. Nothing is refunded or recorded as received.
 */
export async function giveUpDelivery(
  container: MedusaContainer,
  orderId: string,
  { amount, note }: GivenUp,
  actor: AuditActor,
): Promise<boolean> {
  const cash = await readCash(container, orderId);
  if (!cash || (await deliveryToGiveUp(container, cash)) !== amount) return false;
  await recordAuditWithRetry(container, {
    actor,
    action: GIVEN_UP_ACTION,
    entity_type: "order",
    entity_id: orderId,
    before: { to_collect: Math.round(cash.openTotal), owed: amount },
    after: { given_up: amount, note },
  });
  await createOrderCreditLinesWorkflow(container).run({
    input: {
      id: orderId,
      credit_lines: [{ amount: cash.owed, reference: GIVEN_UP, reference_id: actor.user_id ?? "" }],
    },
  });
  const open = Math.round(cash.openTotal);
  const given_up = { amount, note };
  return !(await recordCollected(container, orderId, { amount: 0, open }, actor, given_up));
}

/**
 * "Cash received", once: `amount` whole taka, and `open` = what the page showed as open. When that
 * changed, or on a repeat, nothing is recorded. null = recorded. After the delivery the amount is what
 * `openCash` says to record next.
 *
 * But when the order's total went down after its parcel left, staff say what the customer paid: all that
 * was to be collected then, or only the new amount. For the new one the open payment is replaced
 * first, so nothing nobody owes stays open; 0 = the customer paid nothing. The choice is logged before
 * the money is recorded: when that fails, what was to be collected is still known. The caller holds the
 * order's lock. Any other amount, or a parcel still on its way: nothing is recorded. `parcel_lost`: the
 * Owner chooses in spite of that parcel, as one sent by hand that never arrives cannot be cancelled.
 * Never refunds. `given_up`: from `giveUpDelivery`, kept with the choice; one that stopped is found here.
 */
export async function recordCollected(
  container: MedusaContainer,
  orderId: string,
  { amount, open, parcel_lost }: { amount: number; open: number; parcel_lost?: boolean },
  actor: AuditActor,
  given_up?: GivenUp,
): Promise<{ code: string; message: string } | null> {
  if ((await bookCaptures(container, orderId, actor)).unclear) {
    return { code: "look_first", message: LOOK_FIRST };
  }
  const changed = { code: "cash_changed", message: CASH_CHANGED };
  const before = await readCash(container, orderId);
  const delivered = before?.order.fulfillments?.some((f) => f.delivered_at && !f.canceled_at);
  if (!before || !delivered || before.open.length !== 1) return changed;
  if (!same(open, before.openTotal)) return changed;
  const old = before.open[0]!;
  const down = wentDown(before);
  const waiting = down && notAllIn(before);
  // As `refuseBeforeDelivery`: this money comes with a parcel that is not delivered yet. Is one on its
  // way, then the Owner may choose all the same (`parcel_lost`).
  if (isToCome(before) && !waiting) return notDelivered(before);
  const next = nextToRecord(before.order, old);
  if (!down && !same(amount, next.amount)) return changed;
  const unsure = down && unsureText(before);
  if (unsure) return { code: "online_unsure", message: unsure };
  if (waiting && !parcel_lost) return changed;
  const full = !down || same(amount, before.openTotal);
  if (!full && !same(amount, before.owed)) return changed;

  const to_collect = Math.round(down ? before.openTotal : next.amount);
  const gave =
    given_up ?? (down && amount === 0 ? await unsavedGiveUp(container, before) : undefined);
  const paidLess: PaidLess = {
    at: new Date().toISOString(),
    by: actor.user_id,
    to_collect,
    paid: amount,
    ...(gave && { given_up: gave }),
  };
  let payment: Payment | undefined = old;
  if (!full) {
    for (let tried = 1; ; tried++) {
      try {
        payment = (await openExactly(container, orderId, 0, paidLess))?.open[0];
        break;
      } catch (err) {
        if (tried < TRIES) continue;
        const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
        logger.error(`${JOB_ALERT} cash payment not replaced: ids=${orderId}`);
        await keepOnly(container, orderId, old.id).catch((e: Error) =>
          logger.error(`[cash payment] ${orderId}: ${e.message}`),
        );
        throw err;
      }
    }
  }
  const log = (action: string) =>
    recordAuditWithRetry(container, {
      actor,
      action,
      entity_type: "order",
      entity_id: orderId,
      before: { to_collect, owed: Math.round(before.owed) },
      after: { customer_paid: amount, ...(waiting && { parcel_not_delivered: true }) },
    });
  if (down) await log("payment.cash_choice");
  if (!payment || amount === 0) return null;
  const money = { payment_id: payment.id, amount: down ? openAmount(payment) : next.amount };
  await captureCash(container, orderId, money, actor);
  await log("payment.cash_received");
  return null;
}
