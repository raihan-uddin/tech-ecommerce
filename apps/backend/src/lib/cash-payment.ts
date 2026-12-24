import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { IPaymentModuleService, MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  Modules,
  PaymentCollectionStatus,
  PaymentSessionStatus,
} from "@medusajs/framework/utils";
import { createOrderPaymentCollectionWorkflow } from "@medusajs/medusa/core-flows";
import { auditActor } from "./audit/actor";
import { type AuditActor, recordAuditWithRetry } from "./audit/record";
import { amountToRecord, cashOut, openAmount, type PaymentWithCash } from "./cash-out";
import {
  cashMayBeOut,
  type FulfilmentRow,
  PARCEL_COD_FIELDS,
  type PackLine,
  sentCod,
} from "./courier-api/booking";
import { JOB_ALERT } from "./job-alerts";
import { COD_PROVIDER, SHOWROOM_PROVIDER } from "./seed-store";

// The open payment of a cash on delivery or showroom order (issues 1708, 1845). Design:
// docs/architecture/cod-open-payment.md.

/** Paid by hand: opening or closing a payment calls no gateway. */
export const BY_HAND = [COD_PROVIDER, SHOWROOM_PROVIDER];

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

/** A closed payment's session would still count in its collection's authorised amount. */
export async function closeSession(payments: IPaymentModuleService, p: ClosedPayment) {
  assertByHand(p.provider_id);
  await payments.updatePaymentSession({
    id: p.payment_session_id,
    data: {},
    amount: p.amount,
    currency_code: p.currency_code,
    status: PaymentSessionStatus.CANCELED,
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
};

type Row = {
  id: string;
  status: string;
  is_draft_order: boolean;
  currency_code: string;
  summary?: { pending_difference?: unknown } | null;
  fulfillments?: FulfilmentRow[];
  items?: PackLine[];
  payment_collections?: { id: string; status: string; amount: unknown; payments?: Payment[] }[];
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
  "payment_collections.payments.*",
  "payment_collections.payments.payment_session.metadata",
];

/** The money of an order paid by hand; null for any other (also paid in two ways, or no payment). */
async function readCash(container: MedusaContainer, orderId: string) {
  const { data } = await container
    .resolve(ContainerRegistrationKeys.QUERY)
    .graph({ entity: "order", fields: FIELDS, filters: { id: orderId } });
  const order = data[0] as unknown as Row | undefined;
  if (!order || order.is_draft_order || order.status === "canceled") return null;
  const payments = (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);
  const [provider, other] = new Set(payments.map((p) => p.provider_id));
  if (!provider || other || !BY_HAND.includes(provider)) return null;
  const open = payments.filter((p) => !p.canceled_at && !p.captured_at);
  return {
    order,
    provider,
    open,
    openTotal: open.reduce((sum, p) => sum + openAmount(p), 0),
    owed: Math.max(0, Number(order.summary?.pending_difference)),
  };
}
type Cash = NonNullable<Awaited<ReturnType<typeof readCash>>>;

const same = (a: number, b: number) => Math.round(a) === Math.round(b);

/**
 * The cash that parcels are out with, or have brought in, and that is not recorded yet. Read before
 * the order changes: Medusa then lowers or raises what is owed, but the courier was told the amount
 * of before. null = our records do not say.
 */
function cashOutBefore(cash: Cash): number | null {
  const parcels = cash.order.fulfillments ?? [];
  if (!cashMayBeOut(cash.order)) return 0;
  const saved = cash.open.map(cashOut);
  if (saved.some((out) => out !== null)) {
    return saved.reduce<number>((sum, out) => sum + (out ?? 0), 0);
  }
  if (same(cash.openTotal, cash.owed)) return cash.openTotal;
  // An order that an edit left without its payment before issue 1845.
  const sent = parcels.filter((f) => !f.canceled_at).map(sentCod);
  const received = (cash.order.payment_collections ?? []).some((c) =>
    c.payments?.some((p) => p.captures?.length),
  );
  return received || sent.some((amount) => amount === null)
    ? null
    : sent.reduce<number>((sum, amount) => sum + amount!, 0);
}

/**
 * One open payment of exactly `target`, or none for 0. Reads the order again, so a second try goes on
 * where the first one stopped. Never captures and never refunds.
 */
async function openExactly(container: MedusaContainer, orderId: string, out: number) {
  const cash = await readCash(container, orderId);
  if (!cash) return null;
  const { order, provider, open, owed } = cash;
  const target = Math.max(owed, out);
  if (same(cash.openTotal, target) && open.length === (Math.round(target) > 0 ? 1 : 0)) return cash;

  const payments = container.resolve(Modules.PAYMENT);
  for (const p of open) {
    await payments.cancelPayment(p.id);
    await closeSession(payments, p);
    await payments.updatePaymentCollections(p.payment_collection_id, {
      status: p.captures?.length
        ? PaymentCollectionStatus.PARTIALLY_CAPTURED
        : PaymentCollectionStatus.CANCELED,
    });
  }
  // Medusa's edit or return left one to be paid, without a payment in it.
  const waiting = (order.payment_collections ?? []).filter(
    (c) => ["not_paid", "awaiting"].includes(c.status) && !c.payments?.length,
  );
  let collectionId = waiting[0]?.id;
  if (Math.round(target) > 0) {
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
      metadata: cashMayBeOut(order) ? { cash_out: out } : {},
    });
  } else if (collectionId) {
    await payments.updatePaymentCollections(collectionId, {
      status: PaymentCollectionStatus.CANCELED,
    });
  }
  return readCash(container, orderId);
}

const TRIES = 3;

/**
 * After a change of the order: its open payment is what is still owed, or the cash a parcel already
 * left to collect when that is more (issue 1845). `before` = `readCash` before the change. Never
 * throws: Medusa's change is saved and cannot be undone from here. When it fails the owner gets an
 * email (infra/scripts/log-alerts.sh) and the order shows "Check".
 */
async function keepCashOpen(
  container: MedusaContainer,
  orderId: string,
  before: Cash,
  actor: AuditActor,
) {
  const out = cashOutBefore(before);
  if (out === null) return;
  for (let tried = 1; ; tried++) {
    try {
      const after = await openExactly(container, orderId, out);
      if (!after || same(after.openTotal, before.openTotal)) return;
      await recordAuditWithRetry(container, {
        actor,
        action: "payment.cash_due_changed",
        entity_type: "order",
        entity_id: orderId,
        before: { owed: before.owed, open: before.openTotal },
        after: { owed: after.owed, open: after.openTotal, ...(out > 0 && { cash_out: out }) },
      });
      return;
    } catch (err) {
      if (tried < TRIES) continue;
      const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
      // log-alerts.sh emails the first line: the record id only.
      logger.error(`${JOB_ALERT} cash payment not opened after an order change: ids=${orderId}`);
      logger.error(`[cash payment] ${orderId}: ${(err as Error).message}`);
      return;
    }
  }
}

/**
 * After `holdOrderLock`, on every route that changes what an order owes: `keepCashOpen` runs inside
 * the same lock, before the answer is sent. Also after a refusal or an error, as a change that
 * Medusa undid leaves the payment cancelled.
 */
export async function keepCashOpenAfter(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const orderId = res.locals.lockedOrderId as string | undefined;
  const before = orderId ? await readCash(req.scope, orderId) : null;
  if (!orderId || !before) return next();
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    res.json = json;
    void keepCashOpen(req.scope, orderId, before, auditActor(req)).finally(() => json(body));
    return res;
  }) as typeof res.json;
  next();
}

/**
 * `POST /admin/payments/:id/capture` without an amount records the whole payment. When the order's
 * total went up after its parcel left, that is more than the courier collected: staff record the
 * cash that came in on the order page, which sends the amount.
 */
export async function refuseMoreThanCollected(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if ((req.body as { amount?: unknown } | undefined)?.amount !== undefined) return next();
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment",
    fields: ["amount", "captures.amount", "payment_session.metadata"],
    filters: { id: req.params.id! },
  });
  const payment = data[0] as unknown as PaymentWithCash | undefined;
  if (!payment || same(amountToRecord(payment), openAmount(payment))) return next();
  const amount = Math.round(amountToRecord(payment));
  res.status(409).json({
    type: "not_allowed",
    code: "collected_less",
    message:
      `The order's total changed after its parcel left: ${amount} taka was to be collected then, not the whole amount. Record it with the button under "Order handling" on this page. / ` +
      `পার্সেল পাঠানোর পর অর্ডারের মোট টাকা বদলেছে: তখন পুরো টাকা নয়, ${amount} টাকা নেওয়ার কথা ছিল। এই পেজের "অর্ডার হ্যান্ডলিং"-এর বাটন দিয়ে রেকর্ড করুন।`,
  });
}
