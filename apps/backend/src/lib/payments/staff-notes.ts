import { container as appContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { recordAudit, type AuditActor } from "../audit/record";
import { freeCartOf, inTurn } from "../cart-owner";
import { GATEWAYS } from "./gateways";
import { newerOrder } from "./unsettled-payments";

// What else about online money needs a person, and that the payments themselves do not show
// (issue 518): entries of the activity log that stay in the staff list until staff settle them
// with a note. The settling is an entry too, so there is no table of ours and nothing is ever
// changed in the log. All kinds carry `gateway`, `reference` and `amount` alike.

/**
 * The actions that are listed, each with its kind: one more is one line here and its text in
 * `NOTE_TEXT` (admin/components/unsettled-payments.tsx). An entry about a payment is listed only
 * when the shop has no such payment (it could not be saved, or its session is gone): a saved one
 * is listed from its data. The customer is read from the cart, never kept in the log.
 */
const KINDS = {
  "order.paid_without_stock": "paid_without_stock",
  "payment.refund_needed": "payment_not_saved",
} as const;
type Action = keyof typeof KINDS;
const settledOf = (action: string) => `${action}_settled`;

export type StaffNote = {
  /** The log entry's id. */
  id: string;
  kind: (typeof KINDS)[Action];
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
    products?: { title: string; short: number }[];
  } | null;
  order_id: string | null;
  display_id: number | null;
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
async function rows(id?: string): Promise<Row[]> {
  const found = await pg().raw(
    `select * from (
       select distinct on (e.action, e.entity_id)
              e.id, e.action, e.entity_type, e.entity_id, e.created_at, e.after,
              o.id as order_id, o.display_id,
              coalesce(sa.first_name, ba.first_name) as first_name,
              coalesce(sa.last_name, ba.last_name) as last_name,
              coalesce(sa.phone, ba.phone) as phone,
              newer.id as newer_id, newer.display_id as newer_display_id
         from audit_entry e
         left join "order" o on e.entity_type = 'order' and o.id = e.entity_id
         left join cart on e.entity_type = 'payment' and cart.id = e.after ->> 'cart_id'
         left join cart_address sa on sa.id = cart.shipping_address_id
         left join cart_address ba on ba.id = cart.billing_address_id
         ${newerOrder("e.created_at", "e.entity_type = 'payment'")}
        where e.action = any(?) and e.entity_type in ('order', 'payment')
          and (e.entity_type = 'order'
               or not exists (select 1 from payment p where p.payment_session_id = e.entity_id))
          and not exists (
            select 1 from audit_entry s
             where s.entity_type = e.entity_type and s.entity_id = e.entity_id
               and (s.action = e.action || '_settled'
                    -- "Solved" on the order, or its products were packed (issue 2169)
                    or e.action = 'order.paid_without_stock'
                       and s.action = 'order.stock_short_solved')
               and s.created_at >= e.created_at)
        order by e.action, e.entity_id, e.created_at desc
     ) open
     where ?::text is null or id = ?
     order by created_at`,
    [Object.keys(KINDS), id ?? null, id ?? null],
  );
  return found.rows as Row[];
}

export const staffNotes = async (): Promise<StaffNote[]> =>
  (await rows()).map((r) => ({
    id: r.id,
    kind: KINDS[r.action],
    gateway: GATEWAYS.find((g) => g.slug === r.after?.gateway)?.name ?? "",
    reference: r.after?.reference ?? "",
    amount: Number(r.after?.amount) || null,
    at: new Date(r.created_at).toISOString(),
    customer: [r.first_name, r.last_name].filter(Boolean).join(" ") || null,
    phone: r.phone,
    order: r.order_id ? { id: r.order_id, display_id: Number(r.display_id) } : null,
    newer_order: r.newer_id ? { id: r.newer_id, display_id: Number(r.newer_display_id) } : null,
    products: r.after?.products ?? [],
  }));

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
): Promise<"settled" | "gone" | "no_right"> {
  const [found] = await rows(id);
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
): Promise<"settled" | "gone" | "no_right"> {
  return pg().transaction(async (trx) => {
    await trx.raw(`select pg_advisory_xact_lock(hashtext('technova.staff_note'), hashtext(?))`, [
      id,
    ]);
    const [entry] = await rows(id);
    if (!entry) return "gone";
    if (KINDS[entry.action] === "payment_not_saved" && !mayRefund) return "no_right";
    const { gateway, reference, amount } = entry.after ?? {};
    await recordAudit(appContainer, {
      actor,
      action: settledOf(entry.action),
      entity_type: entry.entity_type,
      entity_id: entry.entity_id,
      after: { gateway, reference, amount, note },
    });
    return "settled";
  });
}
