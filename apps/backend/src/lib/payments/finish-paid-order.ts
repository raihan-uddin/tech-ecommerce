import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  OrderWorkflowEvents,
} from "@medusajs/framework/utils";
import { recordAudit } from "../audit/record";
import { saveOrderSaleUnits } from "../order-sale-unit";
import { gatewayStatus } from "./ask-gateway";
import { EXECUTE_NOTE, executeMayBeSent } from "./execute-note";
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
 * - `not_for_order`: this money cannot belong to that order: it is paid in another way, cancelled,
 *   or costs something else. Only here "refund needed" is right, and only if the money arrived:
 *   this result does not say that it did.
 * - `staff`: a person decides. The order may need this money, so never "refund needed". Also for a
 *   payment that failed at first (session `error`) and one that staff were told about before.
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
 * - `not_for_order`: the order is cancelled, paid in another way or has another total, or the
 *   payment belongs to another cart or order.
 * - `settled`: staff dealt with this money before, or a refund of it is recorded.
 */
export type SavePaymentResult =
  { paymentId: string } | { refused: "not_paid" | "unclear" | "not_for_order" | "settled" };

/**
 * For a payment `finishPaidOrder` answers `staff` for, when a staff member says that it belongs to
 * this order: asks the gateway again and saves the payment only when it is paid with our reference,
 * amount and currency, also when it is gone from the cart. Nothing is counted, noted or sent: the
 * caller checks the right, then calls `countForOrder` and `announceCountedOrder`.
 *
 * Takes the cart's lock: the caller must not hold it. Safe when pressed twice. Throws only when the
 * database fails.
 */
export async function savePaymentForOrder(
  container: MedusaContainer,
  input: { orderId: string; cartId: string; sessionId: string },
): Promise<SavePaymentResult> {
  // Longer than a gateway takes to answer: a colleague may have pressed at the same moment.
  const saved = await withCart(container, input.cartId, 20, () => saveForOrder(container, input));
  return saved ?? { refused: "unclear" };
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
    // Any of these: the messages were sent, or a checkout got to its end and sent them.
    const { rows: orders } = await raw<{ display_id: number }>(
      `select o.display_id from "order" o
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
               and p.provider_id not in (${marks(ONLINE)}))`,
      [orderId, ...ONLINE],
    );
    if (!orders[0]) return false;
    await announce(container, orderId, { order: orders[0].display_id });
    return true;
  };
  // The repair takes the same lock, so only one of them sends.
  const cartId = rows[0]?.cart_id;
  return cartId
    ? container.resolve(Modules.LOCKING).execute(cartId, work, { timeout: 30 })
    : work();
}

/** Written before the payment is saved: a repair that is cut off is found again by it. */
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
            ps.payment_collection_id as collection_id,
            ps.deleted_at is null and ps.status <> 'canceled' and exists (
              select 1 from cart_payment_collection cpc
               where cpc.payment_collection_id = ps.payment_collection_id
                 and cpc.cart_id = ? and cpc.deleted_at is null) as on_cart,
            exists (select 1 from audit_entry e
                     where e.entity_type = 'payment' and e.entity_id = ps.id
                       and (e.action = 'payment.refund_needed' or ${SENT_BACK})) as told
       from payment_session ps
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
  if (paidOtherwise || order.status === "canceled") return "not_for_order";
  // Medusa deletes a session that was given up: the order may still need its money.
  if (!session) return "staff";
  if (order.status !== "pending" || order.is_draft_order || session.told) return "staff";
  if (payment && (payment.canceled || payment.refunded || !payment.captures)) return "staff";
  if (order.total === null || !sameAmount(money(order.total), money(session.amount))) {
    return "not_for_order";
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
    const status = await gatewayStatus(container, session);
    if (!status) return "unclear";
    if (status !== "captured") {
      // Confirmed at bKash, or may be: "not paid" can still turn into "paid" (issue 1820).
      const sent = gateway.slug === "bkash" && status === "pending";
      return sent && (await executeMayBeSent(session.id)) ? "unclear" : "not_paid";
    }
  }

  const facts = {
    gateway: gateway.slug,
    reference: panelReference(gateway.slug, session.data ?? {}),
    amount: money(session.amount),
    order: order.display_id,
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

  await announce(container, order.id, facts);
  return "repaired";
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

/** `order.placed`, which sends the order messages. The caller holds the cart's lock. */
async function announce(
  container: MedusaContainer,
  orderId: string,
  facts: Record<string, unknown>,
) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const held = await stockHeld(bound(container).raw, orderId);
  if (!held) {
    logger.error(
      `[payments] order ${orderId} is paid, but no stock is held for all of it: check the stock before packing`,
    );
  }
  await container
    .resolve(Modules.EVENT_BUS)
    .emit({ name: OrderWorkflowEvents.PLACED, data: { id: orderId } });
  // Last: until it is there, the event is sent again.
  await note(container, orderId, FINISHED, { ...facts, stock_held: held });
  logger.info(`[payments] order ${orderId} was paid and is finished now`);
}

type Saving = {
  /** On the payment of this cart, and of no other order. */
  fits: boolean;
  canceled: boolean;
  total: string | null;
  provider_id: string;
  amount: string;
  data: Record<string, unknown> | null;
  collection_id: string;
  settled: boolean;
};
/** Medusa's payment module, with the shared context its own methods pass on. */
type Trx = { raw: (sql: string, bindings: unknown[]) => Promise<unknown> };
type Manager = { getTransactionContext: () => Trx };
type Payments = {
  baseRepository_: { transaction: <T>(fn: (m: Manager) => Promise<T>) => Promise<T> };
  authorizePaymentSession: (
    id: string,
    context: object,
    shared: { transactionManager: Manager },
  ) => Promise<{ id: string }>;
};

/** The caller holds the cart's lock. */
async function saveForOrder(
  container: MedusaContainer,
  { orderId, cartId, sessionId }: { orderId: string; cartId: string; sessionId: string },
): Promise<SavePaymentResult> {
  const { raw } = bound(container);
  const { rows } = await raw<Saving>(
    `select ps.provider_id, ps.amount, ps.data, ps.payment_collection_id as collection_id,
            o.status = 'canceled' as canceled,
            (select s.totals->>'current_order_total' from order_summary s
              where s.order_id = o.id and s.deleted_at is null
              order by s.version desc limit 1) as total,
            not o.is_draft_order
              and (exists (select 1 from order_cart oc
                            where oc.order_id = o.id and oc.cart_id = cpc.cart_id
                              and oc.deleted_at is null)
                   or exists (select 1 from order_payment_collection opc
                               where opc.order_id = o.id and opc.deleted_at is null
                                 and opc.payment_collection_id = ps.payment_collection_id))
              and not exists (select 1 from order_payment_collection opc
                               where opc.order_id <> o.id and opc.deleted_at is null
                                 and opc.payment_collection_id = ps.payment_collection_id) as fits,
            exists (select 1 from audit_entry e
                     where e.entity_type = 'payment' and e.entity_id = ps.id
                       and (e.action = 'payment.refund_needed_settled' or ${SENT_BACK})) as settled
       from payment_session ps
       join cart_payment_collection cpc
         on cpc.payment_collection_id = ps.payment_collection_id and cpc.deleted_at is null
       join "order" o on o.id = ? and o.deleted_at is null
      where ps.id = ? and cpc.cart_id = ? and ps.provider_id in (${marks(ONLINE)})`,
    [orderId, sessionId, cartId, ...ONLINE],
  );
  const session = rows[0];
  if (!session?.fits || session.canceled) return { refused: "not_for_order" };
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
    [sessionId, session.collection_id, orderId],
  );
  const mine = payments.find((p) => p.mine);
  if (session.settled || mine?.canceled || mine?.returned) return { refused: "settled" };
  if (payments.some((p) => !p.mine && !p.canceled)) return { refused: "not_for_order" };
  if (mine) {
    if (!mine.captured) return { refused: "unclear" };
    await linkUp(container, cartId, orderId, session.collection_id);
    return { paymentId: mine.id };
  }
  if (session.total === null || !sameAmount(money(session.total), money(session.amount))) {
    return { refused: "not_for_order" };
  }

  const status = await gatewayStatus(container, session);
  if (!status) return { refused: "unclear" };
  if (status !== "captured") {
    // As in `repair`: read here, because the note's own reader does not see a payment that is gone.
    const sent = session.provider_id === BKASH && session.data?.[EXECUTE_NOTE] !== null;
    return { refused: status === "pending" && sent ? "unclear" : "not_paid" };
  }

  const module = container.resolve(Modules.PAYMENT) as unknown as Payments;
  let paymentId: string;
  try {
    // One transaction: a payment that is gone from the cart comes back only together with its money.
    ({ id: paymentId } = await module.baseRepository_.transaction(async (transactionManager) => {
      await transactionManager.getTransactionContext().raw(
        `update payment_session
            set deleted_at = null, updated_at = now()${
              session.provider_id === BKASH
                ? `, data = coalesce(data, '{}'::jsonb) || '{"executed": true}'`
                : ""
            }
          where id = ?`,
        [sessionId],
      );
      return module.authorizePaymentSession(sessionId, {}, { transactionManager });
    }));
  } catch (err) {
    if ((err as MedusaError).type === MedusaError.Types.NOT_ALLOWED) return { refused: "unclear" };
    throw err;
  }
  await linkUp(container, cartId, orderId, session.collection_id);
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
 * For the job: orders placed before `before` whose online payment is still open, and repairs that
 * were cut off. In no fixed order, so that one that stays unclear does not keep others waiting.
 * Returns how many are finished now.
 */
export async function finishPaidOrders(container: MedusaContainer, before: string) {
  const { rows } = await bound(container).raw<{ cart_id: string }>(
    `select cart_id from (
       select oc.cart_id
         from "order" o
         join order_cart oc on oc.order_id = o.id and oc.deleted_at is null
         join cart_payment_collection cpc on cpc.cart_id = oc.cart_id and cpc.deleted_at is null
         join payment_session ps on ps.payment_collection_id = cpc.payment_collection_id
          and ps.deleted_at is null and ps.status not in ('canceled', 'error')
          and ps.provider_id in (${marks(ONLINE)})
        where o.status = 'pending' and not o.is_draft_order and o.deleted_at is null
          and o.created_at < ? and o.created_at > ?::timestamptz - interval '${ASK_HOURS} hours'
          and not exists (
            select 1 from payment p
             where p.payment_collection_id = cpc.payment_collection_id and p.deleted_at is null)
       union
       select e.after->>'cart_id'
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
  for (const { cart_id } of rows) {
    if (Date.now() > end) break;
    try {
      if ((await finishPaidOrder(container, { cartId: cart_id })) === "repaired") done++;
    } catch (err) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`[unfinished orders] payment not finished, next run: ${(err as Error).name}`);
    }
  }
  return done;
}
