import { container as appContainer } from "@medusajs/framework";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { recordAudit, type AuditActor } from "../audit/record";
import { bookingOf, pendingOf, type FulfilmentRow } from "../courier-api/booking";
import { formatPrice } from "../email/format";
import { withOrderMetadataLock } from "../order-metadata";
import { GATEWAYS, money, panelReference } from "./gateways";

// Money a gateway took that no order counts (issue 518): the cart never became an order, or it
// became one with another payment (paid online, that failed, then cash on delivery: the customer
// would pay twice). An order counts a payment through its "capture" transaction, which Medusa
// writes when it places the order. What is left of a payment is
//
//   captured - refunded - counted for its order
//
// and staff decide about it here: count it for the order, or send it back from the merchant
// panel and record that. No gateway is ever called and there is no table of our own: a refund
// sent by hand is Medusa's own `refund` row with the panel's reference as its note, so the
// cancel guard, a late notification and Medusa's refund limit all see it.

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
  order: { id: string; display_id: number } | null;
};

type Row = {
  id: string;
  session_id: string;
  provider_id: string;
  data: Record<string, unknown> | null;
  /** "150.00" */
  amount: string;
  paid_at: Date;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  cart_id: string | null;
  order_id: string | null;
  display_id: number | null;
};
type Knex = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: unknown[] }>;
  transaction: <T>(fn: (trx: Knex) => Promise<T>) => Promise<T>;
};
const pg = () => appContainer.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Knex;

type Filter = { paymentId?: string; orderIds?: string[]; now?: boolean };

/** Gateway payments with money left that no order counts, oldest first. `now`: do not wait. */
async function rows({ paymentId, orderIds, now }: Filter = {}): Promise<Row[]> {
  const found = await pg().raw(
    `select p.id, p.payment_session_id as session_id, p.provider_id, p.data,
            p.captured_at as paid_at, (m.taken - m.returned - m.counted)::text as amount,
            coalesce(sa.first_name, ba.first_name) as first_name,
            coalesce(sa.last_name, ba.last_name) as last_name,
            coalesce(sa.phone, ba.phone) as phone,
            cpc.cart_id, o.id as order_id, o.display_id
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
         select round(coalesce((select sum(c.amount) from capture c
                         where c.payment_id = p.id and c.deleted_at is null), 0), 2) as taken,
                round(coalesce((select sum(r.amount) from refund r
                         where r.payment_id = p.id and r.deleted_at is null), 0), 2) as returned,
                round(coalesce((select sum(ot.amount) from order_transaction ot
                         join capture c on c.id = ot.reference_id and c.payment_id = p.id
                         where ot.order_id = o.id and ot.reference = 'capture'
                           and ot.deleted_at is null), 0), 2) as counted
       ) m
      where p.provider_id = any(?) and p.deleted_at is null and p.captured_at is not null
        and p.captured_at <= now() - make_interval(mins => case when o.id is null then ?::int else ?::int end)
        and (?::text is null or p.id = ?)
        and (?::text[] is null or o.id = any(?))
        and m.taken > m.returned + m.counted
      order by p.captured_at, p.id`,
    [
      GATEWAYS.map((g) => g.provider_id),
      now ? 0 : WAIT_MINUTES,
      now ? 0 : WAIT_MINUTES_ORDERED,
      paymentId ?? null,
      paymentId ?? null,
      orderIds ?? null,
      orderIds ?? null,
    ],
  );
  return found.rows as Row[];
}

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
    order: row.order_id ? { id: row.order_id, display_id: Number(row.display_id) } : null,
  }));

/** Per order: the online money staff still have to decide about, in taka. Others are left out. */
export async function unsettledOf(orderIds: string[]): Promise<Map<string, number>> {
  const sums = new Map<string, number>();
  if (!orderIds.length) return sums;
  for (const row of await rows({ orderIds, now: true })) {
    sums.set(row.order_id!, (sums.get(row.order_id!) ?? 0) + Number(row.amount));
  }
  return sums;
}

/** The warning on the label, the order page and a refused booking. */
export const settleFirst = (amount: number) => ({
  en: `This order also has an online payment of ${formatPrice(amount)}. Settle it before you send the parcel.`,
  bn: `এই অর্ডারে ${formatPrice(amount)} অনলাইন পেমেন্টও আছে। পার্সেল পাঠানোর আগে এর মীমাংসা করুন।`,
});

type Payments = {
  createRefunds: (data: Record<string, unknown>) => Promise<unknown>;
  cancelPayment: (id: string) => Promise<unknown>;
};

/**
 * Runs `fn` with what is left of the payment, or null when nothing is (any more). It holds the
 * cart's lock, which Medusa takes to place an order, so a notification or the shopper's return
 * at the same moment waits and then sees the result; the payment's refund lock, so two clicks or
 * two staff members run one after the other; and the lock of its order, if there is one.
 */
async function withPayment<T>(paymentId: string, fn: (row: Row) => Promise<T>): Promise<T | null> {
  const [found] = await rows({ paymentId });
  if (!found) return null;
  const locking = appContainer.resolve(Modules.LOCKING);
  const locked = () =>
    pg().transaction(async (trx) => {
      await trx.raw(`set local lock_timeout = '20s'`);
      await trx.raw(
        `select pg_advisory_xact_lock(hashtext('technova.refund_request'), hashtext(?))`,
        [paymentId],
      );
      const [row] = await rows({ paymentId });
      if (!row) return null;
      if (!row.order_id) return fn(row);
      return withOrderMetadataLock(appContainer, row.order_id, async () => {
        const [now] = await rows({ paymentId });
        return now ? fn(now) : null;
      });
    });
  return found.cart_id ? locking.execute(found.cart_id, locked, { timeout: 30 }) : locked();
}

const audit = (action: string, row: Row, actor: AuditActor, after: Record<string, unknown>) =>
  recordAudit(appContainer, {
    actor,
    action,
    entity_type: "payment",
    entity_id: row.session_id,
    after: { gateway: gatewayOf(row).slug, reference: referenceOf(row), ...after },
  });

export type RefundSentResult = "recorded" | "gone" | "too_much" | "repeated";

/**
 * Staff sent `amount` of this payment back from the merchant panel, which gave `reference`.
 * Never more than what is left, and one panel reference once per payment.
 */
export async function refundSentByHand(
  paymentId: string,
  amount: number,
  reference: string,
  actor: AuditActor,
): Promise<RefundSentResult> {
  const result = await withPayment(paymentId, async (row): Promise<RefundSentResult> => {
    const { rows: same } = await pg().raw(
      `select 1 from refund where payment_id = ? and lower(note) = lower(?) and deleted_at is null`,
      [paymentId, reference],
    );
    if (same.length) return "repeated";
    if (Number(money(amount)) > Number(row.amount)) return "too_much";
    // The row itself, not Medusa's refund flow: that one would ask the gateway to send money.
    await (appContainer.resolve(Modules.PAYMENT) as unknown as Payments).createRefunds({
      payment: paymentId,
      amount: Number(money(amount)),
      status: "succeeded",
      note: reference,
      created_by: actor.user_id,
    });
    await audit("payment.refund_sent_by_hand", row, actor, {
      amount: money(amount),
      refund_reference: reference,
    });
    return "recorded";
  });
  return result ?? "gone";
}

export type CountResult = "counted" | "gone" | "no_order" | "sent_out" | "does_not_fit";

/**
 * Staff count this online payment for the order of the same cart, so its courier collects
 * nothing: the order's open payments (cash on delivery) are cancelled and the money due is
 * written to the order as captured. In that order: if the server stops in between, no cash is
 * asked for and the payment is still unsettled. Money beyond what is due stays unsettled, to be
 * refunded.
 *
 * - `sent_out`: a parcel is booked or shipped with the cash to collect.
 * - `does_not_fit`: the order needs no money, or more than this payment.
 */
export async function countForOrder(paymentId: string, actor: AuditActor): Promise<CountResult> {
  const result = await withPayment(paymentId, async (row): Promise<CountResult> => {
    if (!row.order_id) return "no_order";
    const { data } = await appContainer.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: [
        "status",
        "currency_code",
        "summary.*",
        "fulfillments.id",
        "fulfillments.shipped_at",
        "fulfillments.canceled_at",
        "fulfillments.metadata",
        "payment_collections.payments.id",
        "payment_collections.payments.canceled_at",
        "payment_collections.payments.captures.id",
      ],
      filters: { id: row.order_id },
    });
    const order = data[0] as unknown as {
      status: string;
      currency_code: string;
      summary?: { pending_difference?: unknown } | null;
      fulfillments?: FulfilmentRow[];
      payment_collections?: {
        payments?: { id: string; canceled_at?: unknown; captures?: { id: string }[] }[];
      }[];
    };
    if (order.status === "canceled") return "no_order";
    const parcels = (order.fulfillments ?? []).filter((f) => !f.canceled_at);
    if (parcels.some((f) => f.shipped_at || bookingOf(f) || pendingOf(f))) return "sent_out";
    const due = Number(money(Number(order.summary?.pending_difference ?? 0)));
    if (!(due > 0) || due > Number(row.amount)) return "does_not_fit";

    const payments = (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);
    const module = appContainer.resolve(Modules.PAYMENT) as unknown as Payments;
    for (const p of payments) {
      if (p.id !== paymentId && !p.canceled_at && !p.captures?.length) {
        await module.cancelPayment(p.id);
      }
    }
    await appContainer.resolve(Modules.ORDER).addOrderTransactions({
      order_id: row.order_id,
      amount: due,
      currency_code: order.currency_code,
      reference: "capture",
      reference_id: payments.find((p) => p.id === paymentId)!.captures![0]!.id,
    });
    await audit("payment.counted_for_order", row, actor, {
      amount: money(due),
      order_id: row.order_id,
    });
    return "counted";
  });
  return result ?? "gone";
}

const SETTLE_IN_BOX =
  "Part or all of this online payment is not counted for the order. Go to the order queue page and settle it there: count it for the order, or send it back and record the refund. / " +
  "এই অনলাইন পেমেন্টের পুরোটা বা কিছু অংশ অর্ডারে ধরা হয়নি। অর্ডার কিউ পেজে গিয়ে মীমাংসা করুন: অর্ডারে ধরুন, অথবা টাকা ফেরত পাঠিয়ে রিফান্ড রেকর্ড করুন।";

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
