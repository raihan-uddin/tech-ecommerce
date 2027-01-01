import { container as appContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  actorEmail,
  recordAudit,
  recordAuditInTransaction,
  type AuditActor,
} from "../audit/record";
import { freeCartOf, inTurn, takeOffCart } from "../cart-owner";
import { askAbout, standingOf, startedOf } from "./check-payments";
import { sessionRef } from "./gateway-provider";
import { countAndAnnounce, type CountResult } from "./count-for-order";
import { savePaymentForOrder, type SavePaymentResult } from "./finish-paid-order";
import { GATEWAYS } from "./gateways";
import { newerOrder } from "./newer-order";
import { checkOf, CARTS_OF_CUSTOMER } from "./payment-checks";

// What else about online money needs a person, and that the payments themselves do not show
// (issue 518): entries of the activity log that stay in the staff list until staff settle them
// with a note. The settling is an entry too, so there is no table of ours and nothing is ever
// changed in the log. All kinds carry `gateway`, `reference` and `amount` alike.

/**
 * The actions that are listed, each with its kind: one more is one line here and its text in
 * `NOTE_TEXT` (admin/components/unsettled-payments.tsx). An entry about a payment is listed only
 * when the shop has no such payment (it could not be saved, or its session is gone): a saved one
 * is listed from its data. The customer is read from the cart, never kept in the log.
 *
 * `payment.unclear` (issue 521) is written by the payment check when nobody could say whether the
 * payment was made. What it says depends on what came after it (`kindOf`), it is closed with an
 * answer (`UNCLEAR_OUTCOMES`), and after that it can still be "to do".
 */
const KINDS = {
  "order.paid_without_stock": "paid_without_stock",
  "payment.refund_needed": "payment_not_saved",
  "payment.unclear": "payment_unclear",
} as const;
type Action = keyof typeof KINDS;
/** How staff close a payment nobody could say anything about. After the last two there is work left. */
export const UNCLEAR_OUTCOMES = ["not_paid", "send_back", "by_hand"] as const;
export type UnclearOutcome = (typeof UNCLEAR_OUTCOMES)[number];
type Kind =
  | (typeof KINDS)[Action]
  /** Unclear when it was written; now it is this order's payment. */
  | "payment_became_order"
  | "payment_order_cancelled"
  /** Paid, and the cart has an order that may need the money: a person decides. */
  | "payment_for_order"
  /** Staff said what they will do. */
  | "payment_to_do";
const settledOf = (action: string) => `${action}_settled`;

export type StaffNote = {
  /** The log entry's id. */
  id: string;
  kind: Kind;
  gateway: string;
  reference: string;
  /** Null when the gateway took another amount than was asked: the panel shows it. */
  amount: number | null;
  at: string;
  customer: string | null;
  phone: string | null;
  order: { id: string; display_id: number } | null;
  /** A later order with the same phone or email. A hint, nothing more. */
  newer_order: { id: string; display_id: number } | null;
  /** Products of the order that are short. */
  products: { title: string; short: number }[];
  /** How staff closed the unclear entry of this payment before. */
  closed: { outcome: string | null; note: string | null; by: string | null; at: string } | null;
};

type Row = {
  id: string;
  action: Action;
  entity_type: string;
  entity_id: string;
  created_at: Date;
  after: {
    gateway?: string;
    reference?: string;
    amount?: string;
    cart_id?: string;
    order_id?: string;
    products?: { title: string; short: number }[];
  } | null;
  order_id: string | null;
  display_id: number | null;
  order_status: string | null;
  /** The payment itself is saved. */
  saved: boolean;
  closed_outcome: string | null;
  closed_note: string | null;
  closed_by: string | null;
  closed_at: Date | null;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  newer_id: string | null;
  newer_display_id: number | null;
};
type Knex = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: unknown[] }>;
  transaction: <T>(fn: (trx: Knex) => Promise<T>) => Promise<T>;
};
const pg = () => appContainer.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Knex;

/** The newest entry of each payment or order that is not settled since. */
async function rows(
  id?: string,
  { customerId, on = pg() }: { customerId?: string; on?: Pick<Knex, "raw"> } = {},
): Promise<Row[]> {
  const found = await on.raw(
    `select * from (
       select distinct on (e.action, e.entity_id)
              e.id, e.action, e.entity_type, e.entity_id, e.created_at, e.after,
              coalesce(pc.cart_id, e.after ->> 'cart_id') as cart_id,
              o.id as order_id, o.display_id, o.status as order_status,
              paid.id is not null as saved, closed.outcome as closed_outcome,
              closed.note as closed_note, closed.by as closed_by, closed.at as closed_at,
              coalesce(sa.first_name, ba.first_name) as first_name,
              coalesce(sa.last_name, ba.last_name) as last_name,
              coalesce(sa.phone, ba.phone) as phone,
              newer.id as newer_id, newer.display_id as newer_display_id
         from audit_entry e
         left join lateral (
           select p.id, opc.order_id from payment p
             left join order_payment_collection opc
               on opc.payment_collection_id = p.payment_collection_id and opc.deleted_at is null
            where p.payment_session_id = e.entity_id and p.deleted_at is null limit 1
         ) paid on e.entity_type = 'payment'
         left join lateral (
           select s.after ->> 'outcome' as outcome, s.after ->> 'note' as note,
                  s.actor_email as by, s.created_at as at
             from audit_entry s
            where s.entity_type = 'payment' and s.entity_id = e.entity_id
              and s.action = 'payment.unclear_settled' and s.deleted_at is null
            order by s.created_at desc limit 1
         ) closed on e.entity_type = 'payment'
         left join "order" o on o.id = case
           when e.entity_type = 'order' then e.entity_id
           when e.action = 'payment.unclear' then coalesce(paid.order_id, e.after ->> 'order_id')
         end
         left join cart on e.entity_type = 'payment' and cart.id = e.after ->> 'cart_id'
         left join cart_address sa on sa.id = cart.shipping_address_id
         left join cart_address ba on ba.id = cart.billing_address_id
         left join payment_session ps on e.entity_type = 'payment' and ps.id = e.entity_id
         left join payment_check pc
           on e.entity_type = 'payment' and pc.reference = substr(e.entity_id, 8)
          and pc.deleted_at is null
         ${newerOrder(
           // Since the payment was started: the shopper may have ordered before staff were told.
           "coalesce(ps.created_at, pc.created_at, e.created_at)",
           "e.entity_type = 'payment' and n.id is distinct from o.id",
         )}
        where e.action = any(?) and e.entity_type in ('order', 'payment') and e.deleted_at is null
          and case when e.action <> 'payment.unclear' then
            (e.entity_type = 'order' or paid.id is null)
            and not exists (
              select 1 from audit_entry s
               where s.entity_type = e.entity_type and s.entity_id = e.entity_id
                 and (s.action = e.action || '_settled'
                      -- "Solved" on the order, or its products were packed (issue 2169)
                      or e.action = 'order.paid_without_stock'
                         and s.action = 'order.stock_short_solved')
                 and s.created_at >= e.created_at
                 and s.deleted_at is null)
          when closed.at is null then
            -- Saved without an order, or for the order it was found with: listed from its own data.
            (paid.id is null or (paid.order_id is not null and e.after ->> 'order_id' is null))
            and not exists (
              select 1 from audit_entry s
               where s.entity_type = 'payment' and s.entity_id = e.entity_id
                 and s.action = 'payment.refund_needed' and s.deleted_at is null)
          else
            closed.outcome in ('send_back', 'by_hand')
            and not exists (
              select 1 from audit_entry s
               where s.entity_type = 'payment' and s.entity_id = e.entity_id
                 and s.action = 'payment.unclear_done' and s.deleted_at is null)
          end
        order by e.action, e.entity_id, e.created_at desc
     ) open
     where (?::text is null or id = ?)
       and (?::text is null or (entity_type = 'payment' and cart_id in ${CARTS_OF_CUSTOMER}))
     order by created_at`,
    [
      Object.keys(KINDS),
      id ?? null,
      id ?? null,
      customerId ?? null,
      customerId ?? null,
      customerId ?? null,
    ],
  );
  return found.rows as Row[];
}

function kindOf(r: Row): Kind {
  if (r.action !== "payment.unclear") return KINDS[r.action];
  if (r.closed_at) return "payment_to_do";
  if (r.saved) {
    return r.order_status === "canceled" ? "payment_order_cancelled" : "payment_became_order";
  }
  return r.after?.order_id ? "payment_for_order" : "payment_unclear";
}

export const staffNotes = async (): Promise<StaffNote[]> =>
  (await rows()).map((r) => ({
    id: r.id,
    kind: kindOf(r),
    gateway: GATEWAYS.find((g) => g.slug === r.after?.gateway)?.name ?? "",
    reference: r.after?.reference ?? "",
    amount: Number(r.after?.amount) || null,
    at: new Date(r.created_at).toISOString(),
    customer: [r.first_name, r.last_name].filter(Boolean).join(" ") || null,
    phone: r.phone,
    order: r.order_id ? { id: r.order_id, display_id: Number(r.display_id) } : null,
    newer_order: r.newer_id ? { id: r.newer_id, display_id: Number(r.newer_display_id) } : null,
    products: r.after?.products ?? [],
    closed: r.closed_at
      ? {
          outcome: r.closed_outcome,
          note: r.closed_note,
          by: r.closed_by,
          at: new Date(r.closed_at).toISOString(),
        }
      : null,
  }));

/**
 * What this list says about the payments of a customer's carts and orders, for the erase and in its
 * transaction: afterwards nobody could call the customer. `paid`: money arrived without an order.
 * `unclear`: nobody could say, or staff said what they will do and have not done it. A payment that
 * became an order is that order's own money.
 */
export async function openPaymentsOf(customerId: string, on: Pick<Knex, "raw">) {
  const kinds = (await rows(undefined, { customerId, on })).map(kindOf);
  return {
    paid: kinds.includes("payment_not_saved"),
    unclear: kinds.some((k) =>
      ["payment_unclear", "payment_for_order", "payment_to_do"].includes(k),
    ),
  };
}

export type SettleResult =
  | "settled"
  | "gone"
  | "no_right"
  | "no_outcome"
  /** The payment has become an order in the meantime. */
  | "became_order"
  /** Closed as not paid, but the gateway says that it was paid. */
  | "is_paid"
  /** The payment could not be taken off its cart. */
  | "not_freed"
  /** Nothing is saved until staff confirm: what the gateway says is not what they say. */
  | { warning: "no_answer" | "says_not_paid" };

/** The gateway is asked while the cart is held. */
const ASK_MS = 6_000;

/**
 * Closes an unclear entry (issue 521), in one hold of the cart's lock: the order is looked for
 * again, the gateway is asked, the payment leaves its cart, so money that staff send back never
 * becomes an order, and then the answer is saved.
 */
async function settleUnclear(
  found: Row,
  note: string,
  actor: AuditActor,
  { outcome, confirmed }: { outcome?: UnclearOutcome; confirmed?: boolean },
): Promise<SettleResult> {
  const cartId = found.after?.cart_id;
  const email = await actorEmail(appContainer, actor.user_id);
  const { gateway, reference, amount } = found.after ?? {};
  const write = (trx: Knex, action: string, more: object = {}) =>
    recordAuditInTransaction(
      trx,
      {
        actor,
        action,
        entity_type: "payment",
        entity_id: found.entity_id,
        after: { gateway, reference, amount, note, ...more },
      },
      email,
    );
  const ref = sessionRef(found.entity_id);
  /** Under the lock `tellRefundNeeded` takes: no such entry is written in between. */
  const locked = (fn: (trx: Knex) => Promise<SettleResult>) =>
    pg().transaction(async (trx) => {
      await trx.raw(
        `select pg_advisory_xact_lock(hashtext('technova.refund_needed'), hashtext(?))`,
        [ref],
      );
      return fn(trx);
    });

  const work = async (): Promise<SettleResult> => {
    const [entry] = await rows(found.id);
    if (!entry) return "gone";
    const kind = kindOf(entry);
    if (kind !== kindOf(found)) return kind === "payment_to_do" ? "gone" : "became_order";
    if (kind !== "payment_unclear" && kind !== "payment_for_order") {
      return locked(async (trx) => {
        const [still] = await rows(found.id, { on: trx });
        if (!still || kindOf(still) !== kind) return "gone";
        await write(
          trx,
          kind === "payment_to_do" ? "payment.unclear_done" : "payment.unclear_settled",
        );
        return "settled";
      });
    }
    // The order is there already.
    if (!outcome || (outcome === "by_hand" && kind === "payment_for_order")) return "no_outcome";

    const row = await checkOf(ref);
    const said = row
      ? await askAbout(appContainer, row, (await standingOf(appContainer, row)).noted, ASK_MS)
      : ({ said: "unknown" } as const);
    if (outcome === "not_paid") {
      if (said.said === "paid" || said.said === "mismatch") return "is_paid";
      if (said.said === "unknown" && !confirmed) return { warning: "no_answer" };
    }
    if (outcome === "by_hand" && said.said === "not_paid" && !confirmed) {
      return { warning: "says_not_paid" };
    }
    if (cartId) {
      try {
        await takeOffCart(appContainer, cartId, found.entity_id);
      } catch (err) {
        // Not the message: a database error can hold customer data.
        appContainer
          .resolve(ContainerRegistrationKeys.LOGGER)
          .error(`[payments] ${found.entity_id} not taken off its cart: ${(err as Error).name}`);
        return "not_freed";
      }
    }
    return locked(async (trx) => {
      const { rows: told } = await trx.raw(
        `select 1 from audit_entry e
          where e.entity_type = 'payment' and e.entity_id = ? and e.deleted_at is null
            and e.action = 'payment.refund_needed' limit 1`,
        [found.entity_id],
      );
      // The money arrived while the payment was taken off the cart: that entry is the open one now.
      if (told.length && outcome === "not_paid") return "is_paid";
      if (told.length) await write(trx, "payment.refund_needed_settled");
      await write(trx, "payment.unclear_settled", { outcome, gateway_said: said.said });
      return "settled";
    });
  };
  if (!cartId) return work();
  return inTurn(appContainer, cartId, () =>
    appContainer.resolve(Modules.LOCKING).execute(cartId, work, { timeout: 30 }),
  );
}

type SaveRefusal = Extract<SavePaymentResult, { refused: string }>["refused"];
export type CountNoteResult = CountResult | `save_${SaveRefusal}`;

/**
 * Counts the payment of a `payment_for_order` entry for its order (issue 521): the gateway is asked
 * once more, the payment is saved, the order counts it and the entry is closed. When it stops after
 * the saving, or cannot be counted then, the payment is listed from its own data instead.
 */
export async function countNote(id: string, actor: AuditActor): Promise<CountNoteResult> {
  const [found] = await rows(id);
  const cartId = found?.after?.cart_id;
  if (!found?.order_id || !cartId || kindOf(found) !== "payment_for_order") return "gone";
  const row = await checkOf(sessionRef(found.entity_id));
  const started = row && (await startedOf(appContainer, row));
  if (row && !started) return "save_unclear";
  const saved = await savePaymentForOrder(appContainer, {
    orderId: found.order_id,
    cartId,
    sessionId: found.entity_id,
    ...(started && { started }),
  });
  if ("refused" in saved) return `save_${saved.refused}`;
  const result = await countAndAnnounce(saved.paymentId, actor, {}, { now: true });
  if (result !== "counted") return result;
  const { gateway, reference, amount } = found.after ?? {};
  await recordAudit(appContainer, {
    actor,
    action: "payment.unclear_settled",
    entity_type: "payment",
    entity_id: found.entity_id,
    after: { gateway, reference, amount, outcome: "counted", order_id: found.order_id },
  });
  return result;
}

/**
 * Closes the entry with what staff did about it. `gone`: it is not open (any more). `no_right`: a
 * payment the shop could not save is a customer's money, so closing it needs `mayRefund` as well.
 *
 * A payment that holds a cart lets go of it, all in one hold of the cart's lock (`freeCartOf`).
 */
export async function settleNote(
  id: string,
  note: string,
  actor: AuditActor,
  mayRefund: boolean,
  unclear: { outcome?: UnclearOutcome; confirmed?: boolean } = {},
): Promise<SettleResult> {
  const [found] = await rows(id);
  if (found?.action === "payment.unclear") {
    if (!mayRefund) return "no_right";
    return settleUnclear(found, note, actor, unclear);
  }
  const cartId = found?.action === "payment.refund_needed" ? found.after?.cart_id : undefined;
  if (!found || !cartId) return settle(id, note, actor, mayRefund);
  return inTurn(appContainer, cartId, () =>
    appContainer.resolve(Modules.LOCKING).execute(
      cartId,
      async () => {
        const result = await settle(id, note, actor, mayRefund);
        if (result === "settled") await freeCartOf(appContainer, cartId, found.entity_id);
        return result;
      },
      { timeout: 30 },
    ),
  );
}

async function settle(
  id: string,
  note: string,
  actor: AuditActor,
  mayRefund: boolean,
): Promise<SettleResult> {
  const email = await actorEmail(appContainer, actor.user_id);
  return pg().transaction(async (trx) => {
    await trx.raw(`select pg_advisory_xact_lock(hashtext('technova.staff_note'), hashtext(?))`, [
      id,
    ]);
    const [entry] = await rows(id, { on: trx });
    if (!entry) return "gone";
    if (KINDS[entry.action] === "payment_not_saved" && !mayRefund) return "no_right";
    const { gateway, reference, amount } = entry.after ?? {};
    await recordAuditInTransaction(
      trx,
      {
        actor,
        action: settledOf(entry.action),
        entity_type: entry.entity_type,
        entity_id: entry.entity_id,
        after: { gateway, reference, amount, note },
      },
      email,
    );
    return "settled";
  });
}
