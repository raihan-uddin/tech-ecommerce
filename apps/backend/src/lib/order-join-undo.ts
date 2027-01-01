import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { actorEmail, recordAuditInTransaction, type AuditActor } from "./audit/record";
import { joinAuditId, LIVE_CUSTOMER, ROW_LOCK_TIMEOUT } from "./order-join";

/**
 * Staff move an order that joined an account (lib/order-join.ts) back to the guest it came from
 * (issue 2112): the customer says that it is not theirs. The join's entry in the activity log
 * stays, so the order never joins an account by itself again.
 */

// Shown to staff; বাংলা: admin/lib/sdk.ts.
export const NOT_JOINED =
  "Not moved: this order is not in a customer's account because of its email and mobile number. Reload the page.";
export const RETURN_ASKED =
  "Not moved: the customer has asked for a return on this order from the account.";
export const GUEST_GONE = "Not moved: the guest customer record no longer exists.";

type Trx = {
  raw(sql: string, bindings?: unknown): Promise<{ rows: Record<string, unknown>[] }>;
};
type Pg = Trx & { transaction<T>(fn: (trx: Trx) => Promise<T>): Promise<T> };
const pgOf = (scope: MedusaContainer) =>
  scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

type Joined = { account: string; guest: string; joined_at: Date };

/** The order's join, while the order is still in that account and the account is not erased. */
async function joinOf(db: Trx, orderId: string): Promise<Joined | null> {
  const { rows } = await db.raw(
    `select c.id as account, ae.before->>'customer_id' as guest, ae.created_at as joined_at
       from audit_entry ae
       join "order" o on o.id = ? and o.deleted_at is null
       join customer c on c.id = o.customer_id and c.id = ae.after->>'customer_id'
      where ae.id = ? and ${LIVE_CUSTOMER("c")}`,
    [orderId, joinAuditId(orderId)],
  );
  return (rows[0] as Joined | undefined) ?? null;
}

/** When the order joined the account it is in; null for every other order. */
export const joinedAt = async (scope: MedusaContainer, orderId: string) =>
  (await joinOf(pgOf(scope), orderId))?.joined_at ?? null;

/** The caller holds the order's lock and has seen that no change is open on it. */
export async function moveBackToGuest(scope: MedusaContainer, orderId: string, actor: AuditActor) {
  const refuse = (why: string) => new MedusaError(MedusaError.Types.CONFLICT, why);
  const email = await actorEmail(scope, actor.user_id);
  await pgOf(scope).transaction(async (trx) => {
    await trx.raw(`set local lock_timeout = '${ROW_LOCK_TIMEOUT}'`);
    const seen = await joinOf(trx, orderId);
    if (!seen) throw refuse(NOT_JOINED);
    // As the join does: both customer rows in id order, then the order, then everything again.
    await trx.raw(`select 1 from customer where id in (?, ?) order by id for update`, [
      seen.account,
      seen.guest,
    ]);
    await trx.raw(`select 1 from "order" where id = ? for update`, [orderId]);
    if (!(await joinOf(trx, orderId))) throw refuse(NOT_JOINED);
    // A return the account asked for holds its id: the guest could not follow it. Only while it is
    // still going on: one that staff declined (core deletes it), cancelled or finished is over.
    const { rows: asked } = await trx.raw(
      `select 1 from "return" r
        where r.order_id = ? and r.created_by = ? and r.deleted_at is null and r.canceled_at is null
          and not exists (select 1 from return_notice n
                           where n.return_id = r.id and n.finished_at is not null
                             and n.deleted_at is null)
        limit 1`,
      [orderId, seen.account],
    );
    if (asked.length) throw refuse(RETURN_ASKED);
    const { rows: guest } = await trx.raw(
      `select 1 from customer g where g.id = ? and g.has_account = false and ${LIVE_CUSTOMER("g")}`,
      [seen.guest],
    );
    if (!guest.length) throw refuse(GUEST_GONE);
    await trx.raw(`update "order" set customer_id = ?, updated_at = now() where id = ?`, [
      seen.guest,
      orderId,
    ]);
    await recordAuditInTransaction(
      trx,
      {
        actor,
        action: "order.left_account",
        entity_type: "order",
        entity_id: orderId,
        before: { customer_id: seen.account },
        after: { customer_id: seen.guest },
      },
      email,
    );
  });
}
