import { createHash } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { recordAuditInTransaction } from "./audit/record";
import { normalizeBdMobile } from "./bd-mobile";
import { holderConfirmedSql } from "./email-confirmation";
import { withOrderMetadataLock } from "./order-metadata";

/**
 * Orders placed without signing in join the account of the same customer (issue 2112).
 *
 * An order joins account A only when all of this holds, checked again under the locks:
 * - A is a customer account whose email its holder confirmed (`holderConfirmedSql`), every Google
 *   login of A is for that same email, and no email change of A waits for its link;
 * - the order's email is A's email (capitals and outer spaces aside) AND the mobile number of its
 *   delivery address is A's mobile number (both as `normalizeBdMobile` reads them). Never one of
 *   the two alone, so an order without an email never joins;
 * - no other account has that email or that mobile number;
 * - the order belongs to a customer record without an account (the one Medusa keeps for a guest's
 *   email), is not a draft, and neither record was erased;
 * - no change is open on the order, staff never moved it to another customer (a confirmed core
 *   change of type `transfer`), and it has not joined an account before: the activity-log entry
 *   has an id made from the order id, so an order joins by itself once in its life.
 *
 * Only `order.customer_id` changes. The order's email, addresses, cart, payments, returns and
 * sent emails stay as they are, and so does the guest's customer record: it may hold orders of
 * other people who typed the same email.
 *
 * `joinGuestOrders` never throws: a failure is logged and the next run tries again. At most
 * `JOIN_MAX_ORDERS` orders a run. `trigger` says what started the run; it is kept in the log.
 * Nothing calls it yet: the calls come with the email to the customer and the staff's undo.
 */

export const JOIN_MAX_ORDERS = 50;
/** How long one order may wait for a customer row that an erase or an email change holds. */
const ROW_LOCK_TIMEOUT = "3s";

export type JoinTrigger = "email_confirmed" | "sign_in" | "order_placed";

type Row = Record<string, unknown>;
type Trx = {
  raw(sql: string, bindings?: unknown): Promise<{ rows: Row[]; rowCount?: number | null }>;
};
type Pg = Trx & { transaction<T>(fn: (trx: Trx) => Promise<T>): Promise<T> };

const pgOf = (scope: MedusaContainer) =>
  scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

const text = (v: unknown) => (typeof v === "string" ? v : "");
const emailOf = (v: unknown) => text(v).trim().toLowerCase();
const mobileOf = (v: unknown) => normalizeBdMobile(text(v)) ?? "";
/**
 * What may be logged of a failure: the Postgres code or the error's name. Never the message:
 * knex puts the SQL with its bound values (emails, phone numbers) into it.
 */
export const failureOf = (err: unknown) => {
  const e = err as { code?: unknown; name?: unknown } | null;
  return typeof e?.code === "string" ? e.code : typeof e?.name === "string" ? e.name : "unknown";
};

/** The id of an order's one join entry in the activity log. */
export const joinAuditId = (orderId: string) =>
  `audit_${createHash("md5").update(`order.joined_account:${orderId}`).digest("hex")}`;
const JOINED_BEFORE = (order: string) =>
  `exists (select 1 from audit_entry ae
            where ae.id = 'audit_' || md5('order.joined_account:' || ${order}))`;

/** A change is open on the order, or staff moved it to another customer. */
const HELD = (order: string) =>
  `exists (select 1 from order_change oc
            where oc.order_id = ${order} and oc.deleted_at is null
              and (oc.status in ('pending', 'requested')
                   or (oc.change_type = 'transfer' and oc.status = 'confirmed')))`;

/** The account `c` has a Google login whose address is not the account's email. */
const OTHER_GOOGLE = (c: string) =>
  `exists (select 1 from auth_identity ai
             join provider_identity pi on pi.auth_identity_id = ai.id
            where ai.app_metadata->>'customer_id' = ${c}.id and ai.deleted_at is null
              and pi.deleted_at is null and pi.provider = 'google'
              and lower(btrim(coalesce(pi.user_metadata->>'email', '')))
                  is distinct from lower(btrim(${c}.email)))`;

/** A link that would change the email of the account `c` still works. */
const EMAIL_CHANGING = (c: string) =>
  `exists (select 1 from email_change_token ct
            where ct.customer_id = ${c}.id and ct.consumed_at is null and ct.expires_at > now()
              and ct.deleted_at is null)`;

const LIVE = (c: string) => `${c}.deleted_at is null and ${c}.metadata->>'erased_at' is null`;

/** The account as the join needs it, or null when its holder has not confirmed its email. */
async function accountOf(db: Trx, customerId: string) {
  const { rows } = await db.raw(
    `select c.email, c.phone from customer c
      where c.id = ? and c.has_account = true and ${LIVE("c")} and ${holderConfirmedSql("c.id")}
        and not ${OTHER_GOOGLE("c")} and not ${EMAIL_CHANGING("c")}`,
    [customerId],
  );
  const email = emailOf(rows[0]?.email);
  const mobile = mobileOf(rows[0]?.phone);
  return email && mobile ? { email, mobile, stored: text(rows[0]?.email) } : null;
}

/**
 * True when this email or this mobile number is also another account's.
 *
 * Known limit (review of PR 2278): this sees committed rows only. Another account that is saving
 * the same mobile number at this moment is not seen, and locking customers by phone would not see
 * it either (its row still has its old number). Its number is then shared after the join, as it
 * would be without one: the phone guard checks before the write, not with it. The email is still
 * this account's, confirmed by its holder, and staff can move the order back. The cure is one
 * account per number in the database, not here.
 */
async function sharedWithAnotherAccount(
  db: Trx,
  customerId: string,
  who: { email: string; mobile: string },
) {
  // Accounts keep their mobile number as `normalizeBdMobile` writes it (lib/customer-phone.ts).
  const { rows } = await db.raw(
    `select 1 from customer
      where id <> ? and has_account = true and deleted_at is null
        and (lower(btrim(email)) = ? or phone = ?) limit 1`,
    [customerId, who.email, who.mobile],
  );
  return rows.length > 0;
}

type Candidate = { id: string; guest: string };

/**
 * A guest's orders with the account's email and mobile number that can join now, newest first:
 * an order that cannot join does not take the place of an older one.
 */
async function candidates(
  db: Trx,
  who: { email: string; mobile: string; stored: string },
  max: number,
): Promise<Candidate[]> {
  // The unique index (email, has_account) finds the guest record: a checkout stores the email in
  // lower case; the account's own spelling covers a record staff or an import made.
  const { rows } = await db.raw(
    `select o.id, o.customer_id as guest, a.phone
       from customer g
       join "order" o on o.customer_id = g.id
       left join order_address a on a.id = o.shipping_address_id and a.deleted_at is null
      where g.email in (?, ?) and g.has_account = false and ${LIVE("g")}
        and o.deleted_at is null and o.is_draft_order = false
        and lower(btrim(o.email)) = ?
        and not ${JOINED_BEFORE("o.id")} and not ${HELD("o.id")}
      order by o.created_at desc`,
    [who.email, who.stored, who.email],
  );
  return rows
    .filter((r) => mobileOf(r.phone) === who.mobile)
    .slice(0, max)
    .map((r) => ({ id: text(r.id), guest: text(r.guest) }));
}

/** One order, in its own transaction, under the order's lock. True when it joined. */
async function joinOne(
  scope: MedusaContainer,
  customerId: string,
  order: Candidate,
  trigger: JoinTrigger,
) {
  return withOrderMetadataLock(scope, order.id, () =>
    pgOf(scope).transaction(async (trx) => {
      await trx.raw(`set local lock_timeout = '${ROW_LOCK_TIMEOUT}'`);
      // Both customer rows first, in id order, as an erase and an email change lock theirs; only
      // then is everything read again, in a statement of its own.
      await trx.raw(`select 1 from customer where id in (?, ?) order by id for update`, [
        customerId,
        order.guest,
      ]);
      const who = await accountOf(trx, customerId);
      // Again here: another account may have got this email or number since the run began.
      if (!who || (await sharedWithAnotherAccount(trx, customerId, who))) return false;
      const { rows } = await trx.raw(
        `select o.email, a.phone
           from "order" o
           join customer g on g.id = o.customer_id
           left join order_address a on a.id = o.shipping_address_id and a.deleted_at is null
          where o.id = ? and o.customer_id = ? and o.deleted_at is null
            and o.is_draft_order = false
            and g.has_account = false and ${LIVE("g")}
            and not ${JOINED_BEFORE("o.id")}
            and not ${HELD("o.id")}
          for update of o`,
        [order.id, order.guest],
      );
      const found = rows[0];
      if (!found || emailOf(found.email) !== who.email || mobileOf(found.phone) !== who.mobile) {
        return false;
      }
      await trx.raw(`update "order" set customer_id = ?, updated_at = now() where id = ?`, [
        customerId,
        order.id,
      ]);
      // Last: an audit entry takes a lock for the whole shop. Ids only, no email or phone.
      await recordAuditInTransaction(
        trx,
        {
          actor: { user_id: null, role: "customer", ip: null, user_agent: null },
          action: "order.joined_account",
          entity_type: "order",
          entity_id: order.id,
          before: { customer_id: order.guest },
          after: { customer_id: customerId, trigger },
        },
        null,
        joinAuditId(order.id),
      );
      return true;
    }),
  );
}

/** Joins what can be joined to this account; the ids of the orders that joined. Never throws. */
export async function joinGuestOrders(
  scope: MedusaContainer,
  customerId: string,
  trigger: JoinTrigger,
  max = JOIN_MAX_ORDERS,
): Promise<string[]> {
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  const joined: string[] = [];
  try {
    const pg = pgOf(scope);
    const who = await accountOf(pg, customerId);
    if (!who) return joined;
    const orders = await candidates(pg, who, max);
    if (!orders.length || (await sharedWithAnotherAccount(pg, customerId, who))) return joined;
    for (const order of orders) {
      try {
        if (await joinOne(scope, customerId, order, trigger)) joined.push(order.id);
      } catch (err) {
        // Busy (a lock, an erase) or joined by another run meanwhile: the next run looks again.
        logger.warn(`order join: ${order.id} skipped: ${failureOf(err)}`);
      }
    }
  } catch (err) {
    logger.error(`order join failed: ${failureOf(err)}`);
  }
  return joined;
}
