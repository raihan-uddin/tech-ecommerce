import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  OrderWorkflowEvents,
} from "@medusajs/framework/utils";
import { atMost } from "../at-most";
import { recordAudit, recordAuditInTransaction } from "../audit/record";
import { orderNumberFact } from "../order-number";
import { saveOrderSaleUnits } from "../order-sale-unit";
import { gatewayAnswer } from "./ask-gateway";
import { EXECUTE_NOTE, executeMayBeSent } from "./execute-note";
import { sessionRef } from "./gateway-provider";
import { GATEWAYS, money, panelReference, sameAmount } from "./gateways";
import { settleDiscounts } from "./kept-discount";

// An order that exists while its online payment is still open (issue 2119): the checkout stopped
// after it made the order and before it saved the payment. One repair for everybody who finds it:
// the customer's next try, the gateway's message, the job for unfinished orders and the payment
// check (issue 521).

/**
 * - `no_order`: the cart has no order. Nothing was asked; complete the cart as usual.
 * - `repaired`: paid. The payment is saved, the order counts it, and `order.placed` is sent.
 * - `complete`: the order had this payment already. Nothing to do.
 * - `not_paid`: the gateway says so. Nothing changed; it may still be paid.
 * - `unclear`: no clear answer, or the cart is in use. Nothing changed; ask again later.
 * - `not_for_order`: the order is paid in another way, or cancelled. Only here "refund needed" is
 *   right, and only if the money arrived: this result does not say that it did.
 * - `staff`: a person decides. The order may need this money, so never "refund needed". For an
 *   amount that is not the order's, or not the one we asked the gateway for; a payment of another
 *   cart; one that failed at first (session `error`); and one that staff were told about before.
 */
export type PaidOrderResult =
  "no_order" | "repaired" | "complete" | "not_paid" | "unclear" | "not_for_order" | "staff";

/**
 * Asks the gateway about the open payment of a cart that has an order, and finishes the order when
 * it is paid with our reference, amount and currency. Only a question to the gateway: money is
 * never taken, sent back or cancelled here. A cash order is never finished.
 *
 * `sessionId`: the payment the caller asks for ("payses_…"), also one that is no longer on the cart.
 * Without it: the cart's one open online payment.
 *
 * Takes the cart's lock: the caller must not hold it. Safe to call again and from two places at
 * once. Throws only when the database fails; call it again then, and tell staff nothing yet.
 */
export async function finishPaidOrder(
  container: MedusaContainer,
  { cartId, sessionId }: { cartId: string; sessionId?: string },
): Promise<PaidOrderResult> {
  const first = await look(container, cartId, sessionId);
  // Decided without a lock: nothing here changes any more, or nothing is there yet.
  if (typeof first === "string") return first;
  return (
    (await withCart(container, cartId, 1, () => repair(container, cartId, sessionId))) ?? "unclear"
  );
}

/** Null when the cart stays in use for `seconds`: the checkout itself may still be running. */
async function withCart<T>(
  container: MedusaContainer,
  cartId: string,
  seconds: number,
  work: () => Promise<T>,
): Promise<T | null> {
  let free = false;
  try {
    return await container.resolve(Modules.LOCKING).execute(
      cartId,
      () => {
        free = true;
        return work();
      },
      { timeout: seconds },
    );
  } catch (err) {
    // Each lock provider has its own error for it.
    if (!free && /timed-out acquiring lock/i.test((err as Error).message)) return null;
    throw err;
  }
}

/**
 * - `paymentId`: saved now, or it was saved before.
 * - `not_paid`: the gateway says so, or it was another amount or currency.
 * - `unclear`: no clear answer, or the cart is in use. Staff try again later.
 * - `not_for_order`: the order is cancelled or paid in another way, or the payment belongs to
 *   another cart or order.
 * - `settled`: staff dealt with this money before, or a refund of it is recorded.
 */
export type SavePaymentResult =
  { paymentId: string } | { refused: "not_paid" | "unclear" | "not_for_order" | "settled" };

/**
 * What the shop kept of a payment when it was started. Medusa deletes a session that was given up,
 * while its page can still be paid. `data`: what the gateway is asked with.
 */
export type StartedPayment = {
  provider_id: string;
  /** "5120.00" */
  amount: string;
  currency_code: "bdt";
  data: Record<string, unknown>;
};

/**
 * For a payment `finishPaidOrder` answers `staff` for, when a staff member says that it belongs to
 * this order: asks the gateway again and saves the payment only when it is paid with our reference
 * and amount. `started` is used when its session is gone; it only says what to ask, and is never a
 * proof of payment. The order's total is not compared: `countForOrder` does that. Nothing is
 * counted, noted or sent: the caller checks the right, then calls `countAndAnnounce`, with
 * `now: true`: without it a payment saved less than 2 minutes ago is `gone`.
 *
 * The cart, the session and `started` must come from the server's own record, never from a request:
 * for a session that is gone, nothing here can tell whose payment it was.
 *
 * Takes the cart's lock: the caller must not hold it. Safe when pressed twice. One at a time; who
 * waits 20 seconds gets `unclear`, with nothing saved. Throws only when the
 * database fails.
 */
export async function savePaymentForOrder(
  container: MedusaContainer,
  input: { orderId: string; cartId: string; sessionId: string; started?: StartedPayment },
): Promise<SavePaymentResult> {
  // Longer than a gateway takes to answer: a colleague may have pressed at the same moment.
  const save = () => withCart(container, input.cartId, 20, () => saveForOrder(container, input));
  const busy = new Error("busy");
  const saved = await oneSave(Date.now() + 20_000, () => busy, save).catch((err) => {
    if (err !== busy) throw err;
  });
  return saved ?? { refused: "unclear" };
}
/** The gateway is asked inside the transaction of `saveForOrder` (gateway-refunds.ts). */
const oneSave = atMost(1);

/** SQL: the number of an order that never got its messages. Bindings: its id, then `ONLINE`. */
const neverAnnounced = () => `
  select o.display_id from "order" o
   where o.id = ? and o.status <> 'canceled' and not o.is_draft_order and o.deleted_at is null
     and not exists (select 1 from audit_entry e
                      where e.entity_type = 'order' and e.entity_id = o.id
                        and e.action = '${FINISHED}')
     and not exists (select 1 from notification n
                      where n.idempotency_key = 'order-placed:' || o.id
                         or starts_with(n.idempotency_key, 'staff-new-order:' || o.id || ':'))
     and not exists (
       select 1 from order_payment_collection opc
         join payment p on p.payment_collection_id = opc.payment_collection_id
        where opc.order_id = o.id and opc.deleted_at is null and p.deleted_at is null
          and p.provider_id not in (${marks(ONLINE)}))`;

/**
 * In the transaction that counts the payment: the job sends the order messages when the server stops
 * before `announceCountedOrder` (issue 521). Nothing is written when they were sent before.
 */
export async function noteCounted(
  trx: { raw: Raw },
  orderId: string,
  facts: { gateway: string; reference: string | null; amount: string; cart_id: string | null },
) {
  const { rows } = await trx.raw<{ display_id: number }>(neverAnnounced(), [orderId, ...ONLINE]);
  if (!rows[0]) return;
  await recordAuditInTransaction(trx, {
    actor: { user_id: null, role: null },
    action: FOUND,
    entity_type: "order",
    entity_id: orderId,
    after: { ...facts, ...orderNumberFact(rows[0].display_id), counted: true },
    source: "system",
  });
}

/**
 * After `countForOrder` answered `counted`: the customer gets the usual order messages, once, and
 * only when they were never sent for this order. True when they are sent now. Safe to call again.
 */
export async function announceCountedOrder(
  container: MedusaContainer,
  orderId: string,
): Promise<boolean> {
  const { raw } = bound(container);
  const { rows } = await raw<{ cart_id: string }>(
    `select cart_id from order_cart where order_id = ? and deleted_at is null
      union
     select cpc.cart_id from order_payment_collection opc
       join cart_payment_collection cpc on cpc.payment_collection_id = opc.payment_collection_id
      where opc.order_id = ? and opc.deleted_at is null and cpc.deleted_at is null limit 1`,
    [orderId, orderId],
  );
  const work = async () => {
    const { rows: orders } = await raw(neverAnnounced(), [orderId, ...ONLINE]);
    return !!orders[0] && announce(container, orderId, {});
  };
  // The repair takes the same lock, so only one of them sends.
  const cartId = rows[0]?.cart_id;
  return cartId
    ? container.resolve(Modules.LOCKING).execute(cartId, work, { timeout: 30 })
    : work();
}

/**
 * Written before the payment is saved: a repair that is cut off is found again by it. `counted`: a
 * staff member had it counted, so only the messages may be missing.
 */
const FOUND = "order.late_payment_found";
/** Written last, after `order.placed` was sent. */
const FINISHED = "order.finished_late";

type Raw = <T>(sql: string, bindings?: unknown[]) => Promise<{ rows: T[] }>;
const pgOf = (container: MedusaContainer) =>
  container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as { raw: Raw };
const ONLINE = GATEWAYS.map((g) => g.provider_id);
const BKASH = GATEWAYS.find((g) => g.slug === "bkash")!.provider_id;
const marks = (list: readonly unknown[]) => list.map(() => "?").join(", ");

type OrderRow = {
  id: string;
  display_id: number;
  status: string;
  is_draft_order: boolean;
  total: string | null;
  /** The repair started, and did not get to its end. */
  begun: boolean;
};
type SessionRow = {
  id: string;
  provider_id: string;
  status: string;
  amount: string;
  data: Record<string, unknown> | null;
  collection_id: string;
  /** Started for this cart. */
  of_cart: boolean;
  /** Still the payment of this cart. */
  on_cart: boolean;
  /** Staff were told to send this money back, or said what they do about it. */
  told: boolean;
};
type PaymentRow = {
  id: string;
  session_id: string;
  canceled: boolean;
  refunded: boolean;
  captures: number;
  /** Captures the order does not count. */
  uncounted: number;
};
/** Staff closed an unclear payment (issue 521): they send it back, or place an order by hand. */
const SENT_BACK = `(e.action = 'payment.unclear_settled'
                            and e.after->>'outcome' in ('send_back', 'by_hand'))`;
type Case = { order: OrderRow; session: SessionRow; payment?: PaymentRow | undefined };

/** The result when it is certain without asking the gateway, else what there is to repair. */
async function look(
  container: MedusaContainer,
  cartId: string,
  sessionId?: string,
): Promise<PaidOrderResult | Case> {
  const { raw } = bound(container);
  const { rows: orders } = await raw<OrderRow>(
    `select o.id, o.display_id, o.status, o.is_draft_order,
            (select s.totals->>'current_order_total' from order_summary s
              where s.order_id = o.id and s.deleted_at is null
              order by s.version desc limit 1) as total,
            exists (select 1 from audit_entry e
                     where e.entity_type = 'order' and e.entity_id = o.id and e.action = '${FOUND}')
            and not exists (select 1 from audit_entry e
                     where e.entity_type = 'order' and e.entity_id = o.id
                       and e.action = '${FINISHED}') as begun
       from "order" o
      where o.deleted_at is null and o.id in (
        select order_id from order_cart where cart_id = ? and deleted_at is null
        union
        select opc.order_id from order_payment_collection opc
          join cart_payment_collection cpc on cpc.payment_collection_id = opc.payment_collection_id
         where cpc.cart_id = ? and cpc.deleted_at is null and opc.deleted_at is null)`,
    [cartId, cartId],
  );
  if (!orders.length) return "no_order";
  if (orders.length > 1) return "staff";
  const order = orders[0]!;

  const { rows: sessions } = await raw<SessionRow>(
    `select ps.id, ps.provider_id, ps.status, ps.amount, ps.data,
            ps.payment_collection_id as collection_id, of_cart,
            of_cart and ps.deleted_at is null and ps.status <> 'canceled' as on_cart,
            exists (select 1 from audit_entry e
                     where e.entity_type = 'payment' and e.entity_id = ps.id
                       and (e.action = 'payment.refund_needed' or ${SENT_BACK})) as told
       from payment_session ps
       cross join lateral (select exists (
         select 1 from cart_payment_collection cpc
          where cpc.payment_collection_id = ps.payment_collection_id
            and cpc.cart_id = ? and cpc.deleted_at is null) as of_cart) c
      where ps.id = ? or (ps.deleted_at is null and ps.payment_collection_id in (
        select payment_collection_id from cart_payment_collection
         where cart_id = ? and deleted_at is null))`,
    [cartId, sessionId ?? "", cartId],
  );
  const { rows: payments } = await raw<PaymentRow>(
    `select p.id, p.payment_session_id as session_id, p.canceled_at is not null as canceled,
            exists (select 1 from refund r
                     where r.payment_id = p.id and r.deleted_at is null) as refunded,
            count(c.id)::int as captures,
            count(c.id) filter (where not exists (
              select 1 from order_transaction ot
               where ot.order_id = ? and ot.reference_id = c.id and ot.deleted_at is null))::int
              as uncounted
       from payment p
       left join capture c on c.payment_id = p.id and c.deleted_at is null
      where p.deleted_at is null and (
        p.payment_session_id = ?
        or p.payment_collection_id in (
          select payment_collection_id from order_payment_collection
           where order_id = ? and deleted_at is null
          union
          select payment_collection_id from cart_payment_collection
           where cart_id = ? and deleted_at is null))
      group by p.id`,
    [order.id, sessionId ?? "", order.id, cartId],
  );

  const live = sessions.filter((s) => s.on_cart);
  const open = live.filter((s) => ONLINE.includes(s.provider_id as (typeof ONLINE)[number]));
  const session = sessionId ? sessions.find((s) => s.id === sessionId) : open[0];
  const payment = payments.find((p) => session && p.session_id === session.id);
  const paidOtherwise = payments.some((p) => p !== payment && !p.canceled);
  if (payment?.captures && !payment.uncounted && !(order.begun && order.status === "pending")) {
    return "complete";
  }
  // A cash order, finished or not: nothing here is about an online payment.
  if (!sessionId && !session) return paidOtherwise ? "complete" : "staff";
  // Of another cart: another order may need it.
  if (session && !session.of_cart) return "staff";
  if (paidOtherwise || order.status === "canceled") return "not_for_order";
  // Medusa deletes a session that was given up: the order may still need its money.
  if (!session) return "staff";
  if (order.status !== "pending" || order.is_draft_order || session.told) return "staff";
  if (payment && (payment.canceled || payment.refunded || !payment.captures)) return "staff";
  // Not known, or staff edited the order.
  if (order.total === null || !sameAmount(money(order.total), money(session.amount))) {
    return "staff";
  }
  if (!session.on_cart || live.length > 1 || session.status === "error") return "staff";
  return { order, session, payment };
}

const bound = (container: MedusaContainer) => {
  const pg = pgOf(container);
  return { raw: pg.raw.bind(pg) as Raw };
};

/** The caller holds the cart's lock: no checkout, cancel or other repair runs beside this. */
async function repair(
  container: MedusaContainer,
  cartId: string,
  sessionId?: string,
): Promise<PaidOrderResult> {
  const found = await look(container, cartId, sessionId);
  if (typeof found === "string") return found;
  const { order, session } = found;
  const { raw } = bound(container);
  const gateway = GATEWAYS.find((g) => g.provider_id === session.provider_id);
  if (!gateway) return "staff";

  if (!found.payment) {
    const answer = await gatewayAnswer(container, session);
    if (!answer) return "unclear";
    if (answer.mismatch) return "staff";
    if (answer.status !== "captured") {
      // Confirmed at bKash, or may be: "not paid" can still turn into "paid" (issue 1820).
      const sent = gateway.slug === "bkash" && answer.status === "pending";
      return sent && (await executeMayBeSent(session.id)) ? "unclear" : "not_paid";
    }
  }

  const facts = {
    gateway: gateway.slug,
    reference: panelReference(gateway.slug, session.data ?? {}),
    amount: money(session.amount),
    ...orderNumberFact(order.display_id),
    cart_id: cartId,
  };
  // First: when this cannot be written, nothing is saved, and the next try starts again.
  if (!order.begun) await note(container, order.id, FOUND, facts);

  const payments = container.resolve(Modules.PAYMENT);
  if (!found.payment) {
    // bKash said that this payment is completed. Marked so, it is never confirmed a second time.
    if (gateway.slug === "bkash") {
      await raw(
        `update payment_session set data = coalesce(data, '{}'::jsonb) || '{"executed": true}'
          where id = ?`,
        [session.id],
      );
    }
    try {
      await payments.authorizePaymentSession(session.id, {});
    } catch (err) {
      // Asked once more by Medusa, and this time there was no clear answer.
      if ((err as MedusaError).type === MedusaError.Types.NOT_ALLOWED) return "unclear";
      throw err;
    }
  }

  await linkUp(container, cartId, order.id, session.collection_id);
  const [payment] = await payments.listPayments(
    { payment_session_id: session.id },
    { relations: ["captures"] },
  );
  const { rows: counted } = await raw<{ reference_id: string }>(
    `select reference_id from order_transaction where order_id = ? and deleted_at is null`,
    [order.id],
  );
  const open = (payment?.captures ?? []).filter(
    (c) => !counted.some((t) => t.reference_id === c.id),
  );
  if (open.length) {
    await container.resolve(Modules.ORDER).addOrderTransactions(
      open.map((c) => ({
        order_id: order.id,
        amount: c.amount,
        currency_code: payment!.currency_code,
        reference: "capture",
        reference_id: c.id,
      })),
    );
  }
  // What the checkout does at its end. Both can be repeated, and never throw.
  await saveOrderSaleUnits(container, order.id);
  await settleDiscounts(container, order.id, cartId);

  // Cancelled while the gateway was asked: staff see the saved payment.
  return (await announce(container, order.id, facts)) ? "repaired" : "not_for_order";
}

const note = (
  container: MedusaContainer,
  orderId: string,
  action: string,
  after: Record<string, unknown>,
) =>
  recordAudit(container, {
    actor: { user_id: null, role: null },
    action,
    entity_type: "order",
    entity_id: orderId,
    after,
    source: "system",
  });

/**
 * `order.placed`, which sends the order messages. False, and nothing is sent, when the order was
 * cancelled meanwhile. The caller holds the cart's lock.
 */
async function announce(
  container: MedusaContainer,
  orderId: string,
  facts: Record<string, unknown>,
) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const { raw } = bound(container);
  // The number as it is now: `facts` may be from before the order had one (issue 2271).
  const { rows } = await raw<{ status: string; display_id: number }>(
    `select status, display_id from "order" where id = ?`,
    [orderId],
  );
  if (rows[0]?.status === "canceled") return false;
  const held = await stockHeld(raw, orderId);
  if (!held) {
    logger.error(
      `[payments] order ${orderId} is paid, but no stock is held for all of it: check the stock before packing`,
    );
  }
  await container
    .resolve(Modules.EVENT_BUS)
    .emit({ name: OrderWorkflowEvents.PLACED, data: { id: orderId } });
  // Last: until it is there, the event is sent again.
  await note(container, orderId, FINISHED, {
    ...facts,
    ...orderNumberFact(rows[0]?.display_id),
    stock_held: held,
  });
  logger.info(`[payments] order ${orderId} was paid and is finished now`);
  return true;
}

/** Medusa's payment module, with the shared context its own methods pass on. */
type Manager = {
  getTransactionContext: () => { raw: (sql: string, bindings: unknown[]) => Promise<unknown> };
};
type Shared = { transactionManager: Manager };
type Payments = {
  baseRepository_: { transaction: <T>(fn: (m: Manager) => Promise<T>) => Promise<T> };
  paymentSessionService_: { create: (row: object, shared: Shared) => Promise<unknown> };
  authorizePaymentSession: (id: string, context: object, shared: Shared) => Promise<{ id: string }>;
};

/** The caller holds the cart's lock. */
async function saveForOrder(
  container: MedusaContainer,
  { orderId, cartId, sessionId, started }: Parameters<typeof savePaymentForOrder>[1],
): Promise<SavePaymentResult> {
  const { raw } = bound(container);
  // The session's own payment collection, or the cart's when the session is gone.
  const { rows: places } = await raw<{
    collection_id: string;
    known: boolean;
    provider_id: string;
    amount: string;
    data: Record<string, unknown> | null;
    of_cart: boolean;
    of_order: boolean;
    of_other_order: boolean;
  }>(
    `select k.collection_id, ps.id is not null as known, ps.provider_id, ps.amount, ps.data,
            exists (select 1 from cart_payment_collection cpc
                     where cpc.payment_collection_id = k.collection_id and cpc.cart_id = ?
                       and cpc.deleted_at is null) as of_cart,
            exists (select 1 from order_payment_collection opc
                     where opc.payment_collection_id = k.collection_id and opc.order_id = ?
                       and opc.deleted_at is null) as of_order,
            exists (select 1 from order_payment_collection opc
                     where opc.payment_collection_id = k.collection_id and opc.order_id <> ?
                       and opc.deleted_at is null) as of_other_order
       from (select coalesce(
               (select payment_collection_id from payment_session where id = ?),
               (select payment_collection_id from cart_payment_collection
                 where cart_id = ? and deleted_at is null
                 order by created_at desc limit 1)) as collection_id) k
       left join payment_session ps on ps.id = ?
      where k.collection_id is not null`,
    [cartId, orderId, orderId, sessionId, cartId, sessionId],
  );
  const { rows: orders } = await raw<{ open: boolean; of_cart: boolean }>(
    `select o.status <> 'canceled' and not o.is_draft_order as open,
            exists (select 1 from order_cart oc
                     where oc.order_id = o.id and oc.cart_id = ? and oc.deleted_at is null) as of_cart
       from "order" o where o.id = ? and o.deleted_at is null`,
    [cartId, orderId],
  );
  const place = places[0];
  const order = orders[0];
  if (!order?.open || !(order.of_cart || place?.of_order)) return { refused: "not_for_order" };
  if (!place) return { refused: "unclear" };
  if (!place.of_cart || place.of_other_order) return { refused: "not_for_order" };

  const { rows: settled } = await raw(
    `select 1 from audit_entry e
      where e.entity_type = 'payment' and e.entity_id = ?
        and (e.action = 'payment.refund_needed_settled' or ${SENT_BACK}) limit 1`,
    [sessionId],
  );
  const { rows: payments } = await raw<{
    id: string;
    mine: boolean;
    canceled: boolean;
    returned: boolean;
    captured: boolean;
  }>(
    `select p.id, p.payment_session_id = ? as mine, p.canceled_at is not null as canceled,
            exists (select 1 from refund r
                     where r.payment_id = p.id and r.deleted_at is null) as returned,
            exists (select 1 from capture c
                     where c.payment_id = p.id and c.deleted_at is null) as captured
       from payment p
      where p.deleted_at is null and (
        p.payment_collection_id = ? or p.payment_collection_id in (
          select payment_collection_id from order_payment_collection
           where order_id = ? and deleted_at is null))`,
    [sessionId, place.collection_id, orderId],
  );
  const mine = payments.find((p) => p.mine);
  if (settled.length || mine?.canceled || mine?.returned) return { refused: "settled" };
  if (payments.some((p) => !p.mine && !p.canceled)) return { refused: "not_for_order" };
  if (mine) {
    if (!mine.captured) return { refused: "unclear" };
    await linkUp(container, cartId, orderId, place.collection_id);
    return { paymentId: mine.id };
  }

  const ask: { provider_id: string; amount: string; data: Record<string, unknown> } | undefined =
    place.known
      ? { ...place, data: place.data ?? {} }
      : started && {
          ...started,
          data: { ...started.data, ref: sessionRef(sessionId), amount: money(started.amount) },
        };
  if (!ask || !ONLINE.some((id) => id === ask.provider_id)) return { refused: "unclear" };
  const bkash = ask.provider_id === BKASH;
  const answer = await gatewayAnswer(container, ask);
  if (!answer) return { refused: "unclear" };
  if (answer.status !== "captured") {
    // As in `repair`. Without a session nobody knows whether an execute was sent.
    const sent = bkash && ask.data[EXECUTE_NOTE] !== null;
    return { refused: answer.status === "pending" && sent ? "unclear" : "not_paid" };
  }

  const service = container.resolve(Modules.PAYMENT) as unknown as Payments;
  // bKash said that this payment is completed. Marked so, it is never confirmed a second time.
  const mark = bkash ? { executed: true } : {};
  let paymentId: string;
  try {
    // One transaction: a session that was gone comes back only together with its money.
    ({ id: paymentId } = await service.baseRepository_.transaction(async (transactionManager) => {
      const shared = { transactionManager };
      if (place.known) {
        await transactionManager.getTransactionContext().raw(
          `update payment_session
              set data = coalesce(data, '{}'::jsonb) || ?::jsonb, deleted_at = null, updated_at = now()
            where id = ?`,
          [JSON.stringify(mark), sessionId],
        );
      } else {
        const data: Record<string, unknown> = { ...ask.data, ...mark };
        // Not the payment's start (issue 521), so it is not kept.
        delete data.created_at;
        await service.paymentSessionService_.create(
          {
            id: sessionId,
            payment_collection_id: place.collection_id,
            provider_id: ask.provider_id,
            amount: Number(ask.amount),
            currency_code: "bdt",
            data,
          },
          shared,
        );
      }
      return service.authorizePaymentSession(sessionId, {}, shared);
    }));
  } catch (err) {
    if ((err as MedusaError).type === MedusaError.Types.NOT_ALLOWED) return { refused: "unclear" };
    throw err;
  }
  await linkUp(container, cartId, orderId, place.collection_id);
  await saveOrderSaleUnits(container, orderId);
  await settleDiscounts(container, orderId, cartId);
  return { paymentId };
}

/**
 * The links and the mark a checkout leaves; a stop may have come before one of them. A cart that
 * points to another order as well keeps that link.
 */
async function linkUp(
  container: MedusaContainer,
  cartId: string,
  orderId: string,
  collectionId: string,
) {
  const { raw } = bound(container);
  const link = container.resolve(ContainerRegistrationKeys.LINK);
  const order = { [Modules.ORDER]: { order_id: orderId } };
  for (const [table, column, id, module] of [
    ["order_cart", "cart_id", cartId, Modules.CART],
    ["order_payment_collection", "payment_collection_id", collectionId, Modules.PAYMENT],
  ] as const) {
    const { rows } = await raw(
      `select 1 from ${table} where ${column} = ? and deleted_at is null`,
      [id],
    );
    if (!rows.length) await link.create({ ...order, [module]: { [column]: id } });
  }
  await raw(
    `update cart set completed_at = now(), updated_at = now() where id = ? and completed_at is null`,
    [cartId],
  );
}

/** Every line whose stock is counted holds its pieces (a stop may have come before that). */
async function stockHeld(raw: Raw, orderId: string) {
  const { rows } = await raw(
    `select 1 from order_item oi
       join order_line_item li on li.id = oi.item_id
       join product_variant v on v.id = li.variant_id and v.manage_inventory
       join product_variant_inventory_item vi on vi.variant_id = v.id and vi.deleted_at is null
      where oi.order_id = ? and oi.deleted_at is null and oi.quantity > oi.fulfilled_quantity
        and not exists (
          select 1 from reservation_item r
           where r.line_item_id = li.id and r.inventory_item_id = vi.inventory_item_id
             and r.deleted_at is null)
      limit 1`,
    [orderId],
  );
  return !rows.length;
}

/** The cart a payment on it belongs to. */
export async function cartOfPayment(container: MedusaContainer, sessionId: string) {
  const { rows } = await bound(container).raw<{ cart_id: string }>(
    `select cpc.cart_id from payment_session ps
       join cart_payment_collection cpc on cpc.payment_collection_id = ps.payment_collection_id
      where ps.id = ? and ps.deleted_at is null and cpc.deleted_at is null limit 1`,
    [sessionId],
  );
  return rows[0]?.cart_id;
}

/** Asked again by the job for this long; later only staff, or the customer's next try, do. */
const ASK_HOURS = 72;
const BATCH = 50;
/** A gateway that does not answer takes 6 seconds for each question. */
const RUN_MS = 2 * 60 * 1000;

/**
 * For the job: orders placed before `before` whose online payment is still open, or saved and not
 * counted by the order, and repairs that were cut off. In no fixed order, so that one that stays unclear does not keep others waiting.
 * Returns how many are finished now.
 */
export async function finishPaidOrders(container: MedusaContainer, before: string) {
  const { rows } = await bound(container).raw<{ cart_id: string; counted_id: string | null }>(
    `select cart_id, counted_id from (
       select oc.cart_id, null as counted_id
         from "order" o
         join order_cart oc on oc.order_id = o.id and oc.deleted_at is null
         join cart_payment_collection cpc on cpc.cart_id = oc.cart_id and cpc.deleted_at is null
         join payment_session ps on ps.payment_collection_id = cpc.payment_collection_id
          and ps.deleted_at is null and ps.status not in ('canceled', 'error')
          and ps.provider_id in (${marks(ONLINE)})
        where o.status = 'pending' and not o.is_draft_order and o.deleted_at is null
          and o.created_at < ? and o.created_at > ?::timestamptz - interval '${ASK_HOURS} hours'
          and (not exists (
                 select 1 from payment p
                  where p.payment_collection_id = cpc.payment_collection_id
                    and p.deleted_at is null)
               or exists (
                 select 1 from payment p
                   join capture c on c.payment_id = p.id and c.deleted_at is null
                  where p.payment_session_id = ps.id and p.deleted_at is null
                    and not exists (
                      select 1 from order_transaction ot
                       where ot.order_id = o.id and ot.reference_id = c.id
                         and ot.deleted_at is null)))
       union
       select e.after->>'cart_id', case when e.after->>'counted' = 'true' then e.entity_id end
         from audit_entry e
        where e.action = '${FOUND}' and e.entity_type = 'order'
          and e.created_at > ?::timestamptz - interval '${ASK_HOURS} hours'
          and not exists (
            select 1 from audit_entry d
             where d.entity_type = 'order' and d.entity_id = e.entity_id
               and d.action = '${FINISHED}')) c
      order by random() limit ${BATCH}`,
    [...ONLINE, before, before, before],
  );
  const end = Date.now() + RUN_MS;
  let done = 0;
  for (const { cart_id, counted_id } of rows) {
    if (Date.now() > end) break;
    try {
      // The repair would leave an order that staff decided about to staff.
      const finished = counted_id
        ? await announceCountedOrder(container, counted_id)
        : (await finishPaidOrder(container, { cartId: cart_id })) === "repaired";
      if (finished) done++;
    } catch (err) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`[unfinished orders] payment not finished, next run: ${(err as Error).name}`);
    }
  }
  return done;
}
