import { container as appContainer } from "@medusajs/framework";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  ChangeActionType,
  ContainerRegistrationKeys,
  generateEntityId,
  MedusaError,
  Modules,
  OrderChangeType,
} from "@medusajs/framework/utils";
import { actorEmail, recordAuditInTransaction, type AuditActor } from "../audit/record";
import {
  bookingOf,
  cashParcels,
  PARCEL_COD_FIELDS,
  pendingOf,
  type OrderRow,
} from "../courier-api/booking";
import { formatPriceExact } from "../email/format";
import { withOrderMetadataLock } from "../order-metadata";
import { openRefundReason, openRefundsOf } from "./gateway-refunds";
import { GATEWAYS, isGatewayProvider, money, panelReference } from "./gateways";
import { refundListed } from "./listed-refunds";

// Money a gateway took that no order counts (issue 518): the cart never became an order, or it
// became one with another payment (paid online, that failed, then cash on delivery: the customer
// would pay twice). An order counts a payment through its "capture" transaction, which Medusa
// writes when it places the order. What is left of a payment is
//
//   captured - refunded - counted for its order
//
// and staff decide about it here: count it for the order, or send it back from the merchant
// panel and record that. No gateway is ever asked to send money (bKash is only asked whether it
// lists the refund staff typed), and there is no table of our own: a refund
// sent by hand is Medusa's own `refund` row with the panel's reference as its note, so the
// cancel guard, a late notification and Medusa's refund limit all see it.
//
// A cancelled order needs no money at all: there, everything captured and not refunded is left,
// counted or not. Read from the payments themselves, so no missed event can hide it.

/** A late notification may still place the order; staff wait that long. */
const WAIT_MINUTES = 15;
/** With an order there is nothing to wait for but the end of the checkout itself. */
const WAIT_MINUTES_ORDERED = 2;

export type UnsettledPayment = {
  /** The payment's id. */
  id: string;
  gateway: string;
  /** What the gateway's merchant panel shows. */
  reference: string;
  /** What is left of it, in taka. */
  amount: number;
  paid_at: string;
  customer: string | null;
  phone: string | null;
  /** The order of the same cart, which another payment pays for. */
  order: { id: string; display_id: number; cancelled: boolean; delivered: boolean } | null;
  /** Paid, no order: a later order with the same phone or email. A hint, nothing more. */
  newer_order: { id: string; display_id: number } | null;
};

export type Row = {
  id: string;
  session_id: string;
  provider_id: string;
  data: Record<string, unknown> | null;
  /** What staff still have to decide about: "150.00" */
  amount: string;
  /** Captured and not refunded, counted for the order or not. */
  held: string;
  /** The part of `held` that no order counts. */
  uncounted: string;
  paid_at: Date;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  cart_id: string | null;
  order_id: string | null;
  display_id: number | null;
  order_status: string | null;
  /** A parcel of the order is delivered. */
  delivered: boolean;
  currency_code: string | null;
  collection_id: string;
  newer_id: string | null;
  newer_display_id: number | null;
};
type Knex = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: unknown[] }>;
  transaction: <T>(fn: (trx: Knex) => Promise<T>) => Promise<T>;
};
const pg = () => appContainer.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Knex;

/**
 * SQL: a later order (`newer`) with the same phone or email as the cart (`cart`, with its
 * addresses `sa` and `ba`) whose payment has no order.
 */
export const newerOrder = (since: string, when: string) => `left join lateral (
         select n.id, n.display_id
           from "order" n
           left join order_address na on na.id = n.shipping_address_id
          where ${when} and n.created_at > ${since} and n.deleted_at is null
            and n.status <> 'canceled'
            and (lower(n.email) = lower(cart.email)
                 or (length(regexp_replace(na.phone, '[^0-9]', '', 'g')) >= 10
                     and right(regexp_replace(na.phone, '[^0-9]', '', 'g'), 10)
                       = right(regexp_replace(coalesce(sa.phone, ba.phone), '[^0-9]', '', 'g'), 10)))
          order by n.created_at limit 1
       ) newer on true`;

type Filter = { paymentId?: string; orderIds?: string[]; now?: boolean; settled?: boolean };

/**
 * Gateway payments with money left that no order needs, oldest first. `now`: do not wait;
 * `settled`: also a payment with nothing left.
 */
async function rows({ paymentId, orderIds, now, settled }: Filter = {}): Promise<Row[]> {
  const found = await pg().raw(
    `select p.id, p.payment_session_id as session_id, p.provider_id, p.data,
            p.captured_at as paid_at,
            (m.taken - m.returned - m.needed)::text as amount,
            (m.taken - m.returned)::text as held,
            greatest(m.taken - m.returned - m.counted, 0)::text as uncounted,
            coalesce(sa.first_name, ba.first_name) as first_name,
            coalesce(sa.last_name, ba.last_name) as last_name,
            coalesce(sa.phone, ba.phone) as phone,
            cpc.cart_id, o.id as order_id, o.display_id, o.status as order_status, o.currency_code,
            exists (select 1 from order_fulfillment ofl
                      join fulfillment f on f.id = ofl.fulfillment_id and f.deleted_at is null
                     where ofl.order_id = o.id and ofl.deleted_at is null
                       and f.delivered_at is not null and f.canceled_at is null) as delivered,
            p.payment_collection_id as collection_id,
            newer.id as newer_id, newer.display_id as newer_display_id
       from payment p
       left join cart_payment_collection cpc
              on cpc.payment_collection_id = p.payment_collection_id and cpc.deleted_at is null
       left join cart on cart.id = cpc.cart_id
       left join cart_address sa on sa.id = cart.shipping_address_id
       left join cart_address ba on ba.id = cart.billing_address_id
       left join order_payment_collection opc
              on opc.payment_collection_id = p.payment_collection_id and opc.deleted_at is null
       left join "order" o on o.id = opc.order_id
       cross join lateral (
         select s.*, case when o.status = 'canceled' then 0 else s.counted end as needed from (
         select round(coalesce((select sum(c.amount) from capture c
                         where c.payment_id = p.id and c.deleted_at is null), 0), 2) as taken,
                round(coalesce((select sum(r.amount) from refund r
                         where r.payment_id = p.id and r.deleted_at is null), 0), 2) as returned,
                round(coalesce((select sum(ot.amount) from order_transaction ot
                         join capture c on c.id = ot.reference_id and c.payment_id = p.id
                         where ot.order_id = o.id and ot.reference = 'capture'
                           and ot.deleted_at is null), 0), 2) as counted
         ) s
       ) m
       ${newerOrder("p.captured_at", "o.id is null")}
      where p.provider_id = any(?) and p.deleted_at is null and p.captured_at is not null
        and p.captured_at <= now() - make_interval(mins => case when o.id is null then ?::int else ?::int end)
        and (?::text is null or p.id = ?)
        and (?::text[] is null or o.id = any(?))
        and (?::boolean or m.taken > m.returned + m.needed)
      order by p.captured_at, p.id`,
    [
      GATEWAYS.map((g) => g.provider_id),
      now ? 0 : WAIT_MINUTES,
      now ? 0 : WAIT_MINUTES_ORDERED,
      paymentId ?? null,
      paymentId ?? null,
      orderIds ?? null,
      orderIds ?? null,
      !!settled,
    ],
  );
  return found.rows as Row[];
}

/** The payment as its books are now, also with nothing left. The caller holds its lock. */
export const paymentNow = async (paymentId: string) =>
  (await rows({ paymentId, now: true, settled: true }))[0]!;

const gatewayOf = (row: Row) => GATEWAYS.find((g) => g.provider_id === row.provider_id)!;
const referenceOf = (row: Row) => panelReference(gatewayOf(row).slug, row.data ?? {});

export const unsettledPayments = async (): Promise<UnsettledPayment[]> =>
  (await rows()).map((row) => ({
    id: row.id,
    gateway: gatewayOf(row).name,
    reference: referenceOf(row),
    amount: Number(row.amount),
    paid_at: new Date(row.paid_at).toISOString(),
    customer: [row.first_name, row.last_name].filter(Boolean).join(" ") || null,
    phone: row.phone,
    order: row.order_id
      ? {
          id: row.order_id,
          display_id: Number(row.display_id),
          cancelled: row.order_status === "canceled",
          delivered: row.delivered,
        }
      : null,
    newer_order: row.newer_id
      ? { id: row.newer_id, display_id: Number(row.newer_display_id) }
      : null,
  }));

/**
 * Per order: the online money staff have to decide about before a parcel leaves, in taka. Orders
 * without any, and cancelled ones, are left out.
 */
export async function unsettledOf(orderIds: string[]): Promise<Map<string, number>> {
  const sums = new Map<string, number>();
  if (!orderIds.length) return sums;
  for (const row of await rows({ orderIds, now: true })) {
    if (row.order_status === "canceled") continue;
    sums.set(row.order_id!, (sums.get(row.order_id!) ?? 0) + Number(row.amount));
  }
  return sums;
}

/** The warning on the label, the order page and a refused booking. */
export const settleFirst = (amount: number) => ({
  en: `An online payment of ${formatPriceExact(amount)} is not counted for this order. Decide on the order queue page before you send the parcel.`,
  bn: `${formatPriceExact(amount)} অনলাইন পেমেন্ট এই অর্ডারে ধরা হয়নি। পার্সেল পাঠানোর আগে অর্ডার কিউ পেজে ঠিক করুন।`,
});

type Context = { transactionManager: { getTransactionContext: () => Trx } };
/** Medusa's order module, with the shared context its own methods pass on. */
type Orders = {
  baseRepository_: {
    transaction: <T>(fn: (m: Context["transactionManager"]) => Promise<T>) => Promise<T>;
  };
  addOrderTransactions: (data: Record<string, unknown>, context: Context) => Promise<unknown>;
  createOrderChange: (data: Record<string, unknown>, context: Context) => Promise<{ id: string }>;
  confirmOrderChange: (data: { id: string }[], context: Context) => Promise<unknown>;
};
export type Trx = Pick<Knex, "raw">;

/**
 * One database transaction for a decision about money: the order's books (Medusa's order module
 * joins it through `context`), the refund rows and the audit entry (`trx`) are all saved, or none
 * is. A try that failed halfway leaves nothing, so staff simply try again.
 */
function together<T>(fn: (orders: Orders, context: Context, trx: Trx) => Promise<T>): Promise<T> {
  const orders = appContainer.resolve(Modules.ORDER) as unknown as Orders;
  return orders.baseRepository_.transaction((transactionManager) =>
    fn(orders, { transactionManager }, transactionManager.getTransactionContext()),
  );
}

/**
 * Runs `fn` with what is left of the payment, or null when nothing is (any more; with `settled`,
 * only when there is no such captured payment). It holds the
 * cart's lock, which Medusa takes to place an order, so a notification or the shopper's return
 * at the same moment waits and then sees the result; the payment's refund lock, so two clicks or
 * two staff members run one after the other; and the lock of its order, if there is one.
 */
export async function withPayment<T>(
  paymentId: string,
  fn: (row: Row) => Promise<T>,
  more: Pick<Filter, "now" | "settled"> = {},
): Promise<T | null> {
  const [found] = await rows({ paymentId, ...more });
  if (!found) return null;
  const locking = appContainer.resolve(Modules.LOCKING);
  const locked = () =>
    pg().transaction(async (trx) => {
      await trx.raw(`set local lock_timeout = '20s'`);
      await trx.raw(
        `select pg_advisory_xact_lock(hashtext('technova.refund_request'), hashtext(?))`,
        [paymentId],
      );
      const [row] = await rows({ paymentId, ...more });
      if (!row) return null;
      if (!row.order_id) return fn(row);
      return withOrderMetadataLock(appContainer, row.order_id, async () => {
        const [again] = await rows({ paymentId, ...more });
        return again ? fn(again) : null;
      });
    });
  return found.cart_id ? locking.execute(found.cart_id, locked, { timeout: 30 }) : locked();
}

/** Written in the transaction of the change it records. `email`: the staff member's. */
export const auditPayment = (
  trx: Trx,
  action: string,
  row: Row,
  { actor, email }: Staff,
  after: Record<string, unknown>,
) =>
  recordAuditInTransaction(
    trx,
    {
      actor,
      action,
      entity_type: "payment",
      entity_id: row.session_id,
      after: { gateway: gatewayOf(row).slug, reference: referenceOf(row), ...after },
    },
    email,
  );

export type Staff = { actor: AuditActor; email: string | null };
export const staffOf = async (actor: AuditActor): Promise<Staff> => ({
  actor,
  email: await actorEmail(appContainer, actor.user_id),
});
/** `fn` in a transaction of its own, when the order's books do not change. */
export const inTransaction = <T>(fn: (trx: Trx) => Promise<T>) => pg().transaction(fn);

export type RefundSentResult =
  | "recorded"
  | "gone"
  | "too_much"
  | "repeated"
  | "unclear"
  | "already_sent"
  | "order_change_open"
  | "not_listed";

/**
 * Staff sent `amount` of this payment back from the merchant panel, which gave `reference`.
 * Never more than what is left, one panel reference once per payment, and not while an earlier
 * refund of the payment is unclear, or sent and not recorded: that one is closed first.
 * `not_listed`: the gateway can say, and lists no refund of this amount with this reference. Staff who are sure pass `unlisted`.
 */
export async function refundSentByHand(
  paymentId: string,
  amount: number,
  reference: string,
  actor: AuditActor,
  unlisted = false,
): Promise<RefundSentResult> {
  if (!unlisted && (await refundListed(paymentId, reference, money(amount))) === false)
    return "not_listed";
  const result = await withPayment(paymentId, async (row): Promise<RefundSentResult> => {
    const reason = openRefundReason(await openRefundsOf(paymentId));
    if (reason) return reason;
    if (await referenceUsed(paymentId, reference)) return "repeated";
    if (Number(money(amount)) > Number(row.amount)) return "too_much";
    await recordRefund(row, amount, reference, actor);
    return "recorded";
  });
  return result ?? "gone";
}

/** What the order was paid beyond its total, in taka: giving that back leaves nothing to pay. */
async function overpaid(orderId: string): Promise<number> {
  const { data } = await appContainer.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["summary.*"],
    filters: { id: orderId },
  });
  const { summary } = data[0] as unknown as { summary?: { pending_difference?: unknown } };
  return Math.max(-Number(money(Number(summary?.pending_difference ?? 0))), 0);
}

export async function referenceUsed(paymentId: string, reference: string): Promise<boolean> {
  const { rows: same } = await pg().raw(
    `select 1 from refund where payment_id = ? and lower(note) = lower(?) and deleted_at is null`,
    [paymentId, reference],
  );
  return same.length > 0;
}

/**
 * Writes down a refund staff sent from the merchant panel, with the payment locked. The rows
 * themselves, not Medusa's refund flow: that one would ask the gateway to send money.
 *
 * The order's own books get the part of it that the order counted, 0 when it counted none: a
 * refund without an entry there would be written by the payment's next refund, with that one's
 * amount. That part also gets a credit line, as in Medusa's own flow: without it the order would
 * owe the refunded money again, and its courier would ask for it. A cancelled order owes nothing.
 *
 * One transaction (`together`), with `close` in it: what the caller changes on the unclear refund
 * that this one answers.
 */
export async function recordRefund(
  row: Row,
  amount: number,
  reference: string,
  actor: AuditActor,
  action = "payment.refund_sent_by_hand",
  close?: (trx: Trx, refundId: string) => Promise<void>,
): Promise<void> {
  const taka = Number(money(amount));
  const counted = Math.max(Number(money(taka - Number(row.uncounted))), 0);
  const credit =
    !row.order_id || row.order_status === "canceled" ? 0 : counted - (await overpaid(row.order_id));
  const staff = await staffOf(actor);
  const id = generateEntityId(undefined, "ref");
  await together(async (orders, context, trx) => {
    await trx.raw(
      `insert into refund (id, payment_id, amount, raw_amount, status, note, created_by)
       values (?, ?, ?, ?::jsonb, 'succeeded', ?, ?)`,
      [
        id,
        row.id,
        taka,
        JSON.stringify({ value: String(taka), precision: 20 }),
        reference,
        actor.user_id,
      ],
    );
    if (row.order_id) {
      await orders.addOrderTransactions(
        {
          order_id: row.order_id,
          amount: counted ? -counted : 0,
          currency_code: row.currency_code!,
          reference: "refund",
          reference_id: id,
        },
        context,
      );
      if (credit > 0) await addCreditLine(orders, context, row, credit, actor);
    }
    await close?.(trx, id);
    await auditPayment(trx, action, row, staff, {
      amount: money(amount),
      refund_reference: reference,
    });
  });
}

/** What Medusa's own refund ends with (its "create-order-refund-credit-lines" workflow). */
async function addCreditLine(
  orders: Orders,
  context: Context,
  { order_id, collection_id }: Row,
  amount: number,
  actor: AuditActor,
) {
  // The action goes in with the change: added on its own, it reaches the database only at the end
  // of the transaction, and Medusa would confirm the change without it.
  const change = await orders.createOrderChange(
    {
      change_type: OrderChangeType.CREDIT_LINE,
      order_id,
      created_by: actor.user_id ?? undefined,
      actions: [
        {
          order_id,
          action: ChangeActionType.CREDIT_LINE_ADD,
          reference: "payment_collection",
          reference_id: collection_id,
          amount,
        },
      ],
    },
    context,
  );
  await orders.confirmOrderChange([{ id: change.id }], context);
}

export type CountResult =
  | "counted"
  | "gone"
  | "no_order"
  | "sent_out"
  | "cash_recorded"
  | "parcel_out"
  | "does_not_fit"
  | "unclear"
  | "already_sent";

/**
 * Staff count this online payment for the order of the same cart, so its courier collects
 * nothing: the order's open cash payment is closed and the money due is written to the order as
 * captured, in one transaction (issue 2016). Money beyond what is due stays unsettled, to be
 * refunded.
 *
 * `delivered` (issue 1978): the parcel is delivered, and the Owner says that no cash was collected.
 *
 * - `sent_out`: a parcel is booked, shipped or handed over with the cash to collect.
 * - `cash_recorded`, `parcel_out`: only with `delivered`. Cash of the order is recorded; nothing is
 *   delivered, or another parcel may still collect cash.
 * - `does_not_fit`: the order needs no money, or more than this payment.
 */
export async function countForOrder(
  paymentId: string,
  actor: AuditActor,
  delivered = false,
): Promise<CountResult> {
  const result = await withPayment(paymentId, async (row): Promise<CountResult> => {
    if (!row.order_id) return "no_order";
    const reason = openRefundReason(await openRefundsOf(paymentId));
    if (reason) return reason;
    const { data } = await appContainer.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: [
        ...PARCEL_COD_FIELDS,
        "status",
        "currency_code",
        "payment_collections.payments.id",
        "payment_collections.payments.captures.id",
      ],
      filters: { id: row.order_id },
    });
    const order = data[0] as unknown as OrderRow & { status: string; currency_code: string };
    if (order.status === "canceled") return "no_order";
    const payments = (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);
    const cash = payments.filter((p) => !isGatewayProvider(p.provider_id ?? ""));
    const parcels = (order.fulfillments ?? []).filter((f) => !f.canceled_at);
    if (delivered) {
      if (cash.some((p) => p.captures?.length)) return "cash_recorded";
      if (!parcels.some((f) => f.delivered_at) || cashParcels(order).some((f) => !f.delivered_at)) {
        return "parcel_out";
      }
    } else if (
      parcels.some((f) => f.shipped_at || f.delivered_at || bookingOf(f) || pendingOf(f))
    ) {
      return "sent_out";
    }
    const due = Number(money(Number(order.summary?.pending_difference ?? 0)));
    if (!(due > 0) || due > Number(row.amount)) return "does_not_fit";

    const capture = payments.find((p) => p.id === paymentId)!.captures![0] as { id?: string };
    const open = cash.filter((p) => !p.canceled_at && !p.captured_at).map((p) => p.id);
    const staff = await staffOf(actor);
    await together(async (orders, context, trx) => {
      // The row itself, not Medusa's cancel: that one saves on its own, and cash has no gateway.
      await trx.raw(
        `update payment set canceled_at = now(), updated_at = now()
          where id = any(?) and canceled_at is null and captured_at is null`,
        [open],
      );
      await orders.addOrderTransactions(
        {
          order_id: row.order_id,
          amount: due,
          currency_code: order.currency_code,
          reference: "capture",
          reference_id: capture.id,
        },
        context,
      );
      await auditPayment(trx, "payment.counted_for_order", row, staff, {
        amount: money(due),
        order_id: row.order_id,
        ...(delivered && { delivered_without_cash: true }),
      });
    });
    return "counted";
  });
  return result ?? "gone";
}

const SETTLE_IN_BOX =
  "Nothing was sent or recorded: part or all of this online payment is not counted for the order. Go to the order queue page: count it for the order there, or send it back from the merchant panel and record that there. / " +
  "কিছু পাঠানো বা রেকর্ড করা হয়নি: এই অনলাইন পেমেন্টের পুরোটা বা কিছু অংশ অর্ডারে ধরা হয়নি। অর্ডার কিউ পেজে যান: সেখানে অর্ডারের পেমেন্ট হিসেবে ধরুন, অথবা মার্চেন্ট প্যানেল থেকে ফেরত পাঠিয়ে সেখানে রেকর্ড করুন।";

/**
 * Middleware for `POST /admin/payments/:id/refund`: 409 while money of this payment is not
 * counted for its order. Medusa's refund would take it off an order that never had it.
 */
export async function refuseRefundOfUnsettled(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (!(await rows({ paymentId: req.params.id!, now: true })).length) return next();
  res.status(409).json({ type: "not_allowed", code: "payment_unsettled", message: SETTLE_IN_BOX });
}

/** For the courier booking: throws while the order has online money staff have not settled. */
export function refuseUnsettled(amount: number | undefined) {
  if (!amount) return;
  const { en, bn } = settleFirst(amount);
  throw new MedusaError(MedusaError.Types.NOT_ALLOWED, `${en} / ${bn}`);
}
