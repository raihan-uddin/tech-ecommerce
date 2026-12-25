import { container as appContainer } from "@medusajs/framework";
import type { Logger } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { currentAuditActor } from "../audit/actor";
import { recordAudit } from "../audit/record";
import { sessionIdOf } from "./gateway-provider";
import type { GatewaySlug } from "./gateways";

type Knex = {
  raw: (sql: string, bindings: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  transaction: <T>(fn: (trx: Knex) => Promise<T>) => Promise<T>;
};

export type RefundNeeded = {
  gateway: GatewaySlug;
  /** Our own reference of the payment. Its session may be gone from the shop. */
  ref: string;
  /** What the gateway's merchant panel shows for it. */
  reference: string;
  /** "500.00", or "?" when the gateway took another amount than was asked. */
  amount: string;
  /** Found from the session while that exists; whoever knows the cart passes it. */
  cart_id?: string;
};

/**
 * Staff still have to decide about a payment of this cart (`tellRefundNeeded`): they place the
 * order by hand or send the money back. Until they settle the entry, or record the whole refund of
 * a saved payment, the shopper must not pay for the cart again, in cash neither. A payment that the
 * shopper gave up (its session is gone) does not count: they chose to order in another way.
 */
export async function refundOpen(collectionId: string): Promise<boolean> {
  const pg = appContainer.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Knex;
  const { rows } = await pg.raw(
    `select 1 from payment_session ps
       join audit_entry e on e.entity_type = 'payment' and e.entity_id = ps.id
                         and e.action = 'payment.refund_needed'
      where ps.payment_collection_id = ? and ps.deleted_at is null
        and not exists (
          select 1 from audit_entry s
           where s.entity_type = e.entity_type and s.entity_id = e.entity_id
             and s.action = 'payment.refund_needed_settled' and s.created_at >= e.created_at)
        and not exists (
          select 1 from payment p
           where p.payment_session_id = e.entity_id and p.deleted_at is null
             and p.amount <= (select coalesce(sum(r.amount), 0) from refund r
                               where r.payment_id = p.id and r.deleted_at is null))
      limit 1`,
    [collectionId],
  );
  return !!rows.length;
}

/**
 * The shop holds money that no staff member has refunded and that no order will use: staff are
 * told in the log and the activity log, once per payment reference however often this is called.
 * From then on the payment is theirs (`paymentStanding`). The staff list on the order queue shows
 * it from the payment itself or, when the shop has none, from this entry (`staffNotes`).
 *
 * True when the entry exists afterwards, written now or before; false when it could not be written
 * (then only the log line is there, and the caller may try again). Never throws.
 */
export async function tellRefundNeeded(needed: RefundNeeded): Promise<boolean> {
  const { gateway, ref, reference, amount } = needed;
  const logger = appContainer.resolve<Logger>(ContainerRegistrationKeys.LOGGER);
  const pg = appContainer.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Knex;
  const entity_id = sessionIdOf(ref);
  const log = () =>
    logger.error(
      `[payments] ${gateway}: REFUND NEEDED BY HAND: send ${amount} BDT from the merchant ` +
        `panel for reference ${reference}. Nothing was sent automatically.`,
    );
  let logged = false;
  try {
    return await pg.transaction(async (trx) => {
      await trx.raw(
        `select pg_advisory_xact_lock(hashtext('technova.refund_needed'), hashtext(?))`,
        [ref],
      );
      const told = await trx.raw(
        `select 1 from audit_entry
          where entity_type = 'payment' and entity_id = ? and action = 'payment.refund_needed' limit 1`,
        [entity_id],
      );
      if (told.rows.length) return true;
      log();
      logged = true;
      const { rows } = await trx.raw(
        `select cpc.cart_id from payment_session ps
           join cart_payment_collection cpc on cpc.payment_collection_id = ps.payment_collection_id
          where ps.id = ? limit 1`,
        [entity_id],
      );
      const cart_id = needed.cart_id ?? rows[0]?.cart_id;
      const actor = currentAuditActor();
      await recordAudit(appContainer, {
        actor,
        action: "payment.refund_needed",
        entity_type: "payment",
        entity_id,
        after: { gateway, reference, amount, ...(cart_id ? { cart_id } : {}) },
        source: actor.user_id ? "medusa" : "system",
      });
      return true;
    });
  } catch (err) {
    if (!logged) log();
    logger.error(
      `[payments] ${gateway}: audit of payment.refund_needed failed: ${(err as Error).message}`,
    );
    return false;
  }
}
