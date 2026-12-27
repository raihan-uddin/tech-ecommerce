import { container as appContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { AuditActor } from "../audit/record";
import { bookCaptures } from "../capture-cash";
import { deliveredAt } from "../cash-advance";
import { BY_HAND, type Cash, CASH_SETTLED } from "../cash-payment";
import {
  balanceOf,
  bookingOf,
  cashParcels,
  PARCEL_COD_FIELDS,
  pendingOf,
  type OrderRow,
} from "../courier-api/booking";
import { announceCountedOrder, noteCounted } from "./finish-paid-order";
import { openRefundReason, openRefundsOf } from "./gateway-refunds";
import { money } from "./gateways";
import { together, type Trx } from "./order-refund";
import {
  auditPayment,
  namesOf,
  paymentNow,
  staffOf,
  withPayment,
  type Row,
} from "./unsettled-payments";

// A file of its own: the courier booking reads the list (unsettled-payments.ts), and counting reads
// the booking.

/**
 * What `closePayments` (lib/cash-payment.ts) does, for an order that owes nothing any more, in the
 * transaction of the caller: the rows themselves, as cash has no gateway to ask. A collection left to
 * be paid is closed too, or "Mark as paid" would offer it. Not the one of the online payment itself.
 */
const closeCash = async (trx: Trx, row: Row, cash: { id?: string }[], open: string[]) => {
  // Also on one that is closed already: a later change of the order must not open this cash again.
  await trx.raw(
    `update payment_session
        set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(?::text, ?::text)
      where id in (select payment_session_id from payment where id = any(?))`,
    [CASH_SETTLED, new Date().toISOString(), cash.map((p) => p.id!)],
  );
  await trx.raw(
    `with closed as (
       update payment set canceled_at = now(), updated_at = now()
        where id = any(?) and canceled_at is null and captured_at is null
        returning payment_session_id, payment_collection_id
     ), sessions as (
       update payment_session set status = 'canceled', updated_at = now()
        where id in (select payment_session_id from closed)
     )
     update payment_collection pc
        set updated_at = now(),
            status = case when exists (
              select 1 from payment p join capture c on c.payment_id = p.id and c.deleted_at is null
               where p.payment_collection_id = pc.id) then 'partially_captured' else 'canceled' end
      where pc.id <> ?
        and (pc.id in (select payment_collection_id from closed)
             or (pc.status in ('not_paid', 'awaiting')
                 and pc.id in (select payment_collection_id from order_payment_collection
                                where order_id = ? and deleted_at is null)
                 and not exists (select 1 from payment_session ps
                                  where ps.payment_collection_id = pc.id and ps.deleted_at is null)))`,
    [open, row.collection_id, row.order_id],
  );
};

export type CountResult =
  | "counted"
  | "gone"
  | "no_order"
  | "sent_out"
  | "cash_recorded"
  | "parcel_out"
  | "parcel_unclear"
  | "look_first"
  | "cash_returned"
  | "does_not_fit"
  | "unclear"
  | "already_sent";

/**
 * What only the Owner can say (issue 1978): no cash was collected at the delivery; and each cancelled
 * parcel is cancelled at its courier too, without cash taken. Both go into the activity log.
 */
export type OwnerSays = { no_cash_collected?: boolean; parcel_cancelled?: boolean };

/**
 * Staff count this online payment for the order of the same cart, so its courier collects
 * nothing: the order's open cash payment is closed and the money due is written to the order as
 * captured, in one transaction (issue 2016). Money beyond what is due stays unsettled, to be
 * refunded. An advance in cash stays on the payment it was recorded on; the rest of that payment is
 * closed. Another online payment that is not captured is left alone: only its gateway can end it.
 *
 * `now`: also a payment that was saved a moment ago.
 *
 * - `sent_out`: a parcel is booked, shipped or handed over with the cash to collect.
 * - `cash_recorded`, `parcel_out`: only with `no_cash_collected`. Cash was recorded since the
 *   delivery (an advance from before it does not count); nothing is delivered, or another parcel may
 *   still collect cash.
 * - `parcel_unclear`: a cancelled parcel may still be at its courier and collect cash.
 * - `look_first`: recorded cash is missing in the order's balance, so what is due is not known.
 * - `cash_returned`: cash was given back, so what is due is not known either.
 * - `does_not_fit`: the order needs no money, or more than this payment.
 */
export async function countForOrder(
  paymentId: string,
  actor: AuditActor,
  says: OwnerSays = {},
  more: { now?: boolean } = {},
): Promise<CountResult> {
  const count = async (row: Row): Promise<CountResult> => {
    if (!row.order_id) return "no_order";
    const reason = openRefundReason(await openRefundsOf(paymentId));
    if (reason) return reason;
    if ((await bookCaptures(appContainer, row.order_id, actor)).unclear) return "look_first";
    const { data } = await appContainer.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: [
        ...PARCEL_COD_FIELDS,
        "status",
        "currency_code",
        "payment_collections.payments.id",
        "payment_collections.payments.captures.id",
        "payment_collections.payments.captures.created_at",
        "payment_collections.payments.refunds.id",
      ],
      filters: { id: row.order_id },
    });
    const order = data[0] as unknown as OrderRow & { status: string; currency_code: string };
    if (order.status === "canceled") return "no_order";
    const payments = (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);
    const cash = payments.filter((p) => BY_HAND.includes(p.provider_id ?? ""));
    const parcels = (order.fulfillments ?? []).filter((f) => !f.canceled_at);
    const withCash = cashParcels(order);
    if (says.no_cash_collected) {
      const since = deliveredAt({ order } as unknown as Cash);
      const captures = cash.flatMap((p) => p.captures ?? []) as { created_at?: string }[];
      if (since === null || withCash.some((f) => !f.delivered_at && !f.canceled_at)) {
        return "parcel_out";
      }
      if (captures.some((c) => +new Date(c.created_at!) >= since)) return "cash_recorded";
    } else if (
      parcels.some((f) => f.shipped_at || f.delivered_at || bookingOf(f) || pendingOf(f))
    ) {
      return "sent_out";
    }
    // After cash was given back, the balance does not say how much of it the customer owes again.
    if (cash.some((p) => (p as { refunds?: unknown[] }).refunds?.length)) return "cash_returned";
    if (!says.parcel_cancelled && withCash.some((f) => f.canceled_at)) return "parcel_unclear";
    const due = Number(money(balanceOf(order) || 0));
    if (!(due > 0) || due > Number(row.amount)) return "does_not_fit";

    const capture = payments.find((p) => p.id === paymentId)!.captures![0] as { id?: string };
    const open = cash.filter((p) => !p.canceled_at && !p.captured_at).map((p) => p.id!);
    const staff = await staffOf(actor);
    await together(async (orders, context, trx) => {
      await closeCash(trx, row, cash, open);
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
        ...(says.no_cash_collected && { delivered_without_cash: true }),
        ...(says.parcel_cancelled && { parcel_cancelled_at_courier: true }),
      });
      await noteCounted(trx as unknown as Parameters<typeof noteCounted>[0], row.order_id!, {
        ...namesOf(row),
        amount: money(due),
        cart_id: row.cart_id,
      });
    });
    return "counted";
  };
  return (await withPayment(paymentId, count, more)) ?? "gone";
}

/**
 * `countForOrder`, and then the usual order messages, when this order never got them: its checkout
 * stopped before it saved the payment (issue 2119). The count stands when they cannot be sent, and
 * the job for unfinished orders sends them (`noteCounted`).
 */
export async function countAndAnnounce(
  paymentId: string,
  actor: AuditActor,
  says: OwnerSays = {},
  more: { now?: boolean } = {},
): Promise<CountResult> {
  const result = await countForOrder(paymentId, actor, says, more);
  if (result !== "counted") return result;
  try {
    const { order_id } = await paymentNow(paymentId);
    if (order_id) await announceCountedOrder(appContainer, order_id);
  } catch (err) {
    // Not the message: a database error can hold customer data.
    appContainer
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(
        `[payments] ${paymentId} is counted, but its order messages are not sent: ${(err as Error).name}`,
      );
  }
  return result;
}
