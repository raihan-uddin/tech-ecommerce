import { container as appContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { recordAudit, type AuditActor } from "../audit/record";
import { GATEWAYS } from "./gateways";

// What else about online money needs a person, and that the payments themselves do not show
// (issue 518): entries of the activity log that stay in the staff list until staff settle them
// with a note. The settling is an entry too, so there is no table of ours and nothing is ever
// changed in the log. All kinds carry `gateway`, `reference` and `amount` alike.

const STOCK = "order.paid_without_stock";
/** Listed only when the shop could not save the payment: a saved one is listed from its data. */
const UNSAVED = "payment.refund_needed";
const settledOf = (action: string) => `${action}_settled`;

export type StaffNote = {
  /** The log entry's id. */
  id: string;
  kind: "paid_without_stock" | "payment_not_saved";
  gateway: string;
  reference: string;
  amount: number;
  at: string;
  order: { id: string; display_id: number } | null;
  /** Products of the order that are short. */
  products: { title: string; short: number }[];
};

type Row = {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  created_at: Date;
  after: {
    gateway?: string;
    reference?: string;
    amount?: string;
    products?: { title: string; short: number }[];
  } | null;
  order_id: string | null;
  display_id: number | null;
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
              o.id as order_id, o.display_id
         from audit_entry e
         left join "order" o on e.entity_type = 'order' and o.id = e.entity_id
        where (e.entity_type, e.action) in (('order', ?), ('payment', ?))
          and (e.entity_type = 'order'
               or not exists (select 1 from payment p where p.payment_session_id = e.entity_id))
          and not exists (
            select 1 from audit_entry s
             where s.entity_type = e.entity_type and s.entity_id = e.entity_id
               and s.action = e.action || '_settled' and s.created_at >= e.created_at)
        order by e.action, e.entity_id, e.created_at desc
     ) open
     where ?::text is null or id = ?
     order by created_at`,
    [STOCK, UNSAVED, id ?? null, id ?? null],
  );
  return found.rows as Row[];
}

export const staffNotes = async (): Promise<StaffNote[]> =>
  (await rows()).map((r) => ({
    id: r.id,
    kind: r.action === STOCK ? "paid_without_stock" : "payment_not_saved",
    gateway: GATEWAYS.find((g) => g.slug === r.after?.gateway)?.name ?? "",
    reference: r.after?.reference ?? "",
    amount: Number(r.after?.amount ?? 0),
    at: new Date(r.created_at).toISOString(),
    order: r.order_id ? { id: r.order_id, display_id: Number(r.display_id) } : null,
    products: r.after?.products ?? [],
  }));

/** Closes the entry with what staff did about it. False when it is not open (any more). */
export async function settleNote(id: string, note: string, actor: AuditActor): Promise<boolean> {
  return pg().transaction(async (trx) => {
    await trx.raw(`select pg_advisory_xact_lock(hashtext('technova.staff_note'), hashtext(?))`, [
      id,
    ]);
    const [entry] = await rows(id);
    if (!entry) return false;
    const { gateway, reference, amount } = entry.after ?? {};
    await recordAudit(appContainer, {
      actor,
      action: settledOf(entry.action),
      entity_type: entry.entity_type,
      entity_id: entry.entity_id,
      after: { gateway, reference, amount, note },
    });
    return true;
  });
}
