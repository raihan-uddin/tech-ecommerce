import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { LOST_HOLD, releaseHoldWorkflow } from "../workflows/stock/release-hold";
import { recordAuditInTransaction, type AuditActor } from "./audit/record";
import { finishPaidOrder } from "./payments/finish-paid-order";
import { PAYMENT_PROVIDERS as OFFLINE } from "./seed-store";

// What an order that was not finished at the checkout can leave behind (issue 1976). Medusa undoes
// such an order step by step and never repeats a step that fails. Repaired here: only what surely
// belongs to nothing any more. An order that exists is never changed: staff call the customer. One
// exception: its online payment turns out to be paid (issue 2119, payments/finish-paid-order.ts).

/** Younger than this it may still be under way: a checkout holds its cart for up to 2 minutes. */
export const LEFT_AFTER_MS = 10 * 60 * 1000;
/** Repairs of each kind per run; the rest waits for the next run. */
export const REPAIR_BATCH = 50;
/** As long as somebody may still finish a payment at a gateway (lib/payments/open-sessions.ts). */
const PAYING_HOURS = 24;

const SYSTEM: AuditActor = { user_id: null, role: null };

type Raw = {
  raw(sql: string, bindings?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
};
type Pg = Raw & { transaction<T>(run: (trx: Raw) => Promise<T>): Promise<T> };
const pgOf = (container: MedusaContainer) =>
  container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

/** No payment record, although there is something to pay: orders of 0 taka need none. */
const NO_PAYMENT = `
  exists (
    select 1 from order_summary s
     where s.order_id = o.id and s.deleted_at is null
       and (s.totals->>'original_order_total')::numeric > 0)
  and not exists (
    select 1 from order_payment_collection opc
      join payment p on p.payment_collection_id = opc.payment_collection_id
     where opc.order_id = o.id and opc.deleted_at is null and p.deleted_at is null)`;

/**
 * An order without any payment record. A finished order from a cart has one, cash on delivery and
 * pay at showroom too. Not meant here: phone orders (made by staff, never from a cart; a removed
 * link still counts, because undoing an order removes it).
 */
const UNFINISHED = `
  o.status = 'pending' and o.is_draft_order = false and o.deleted_at is null
  and exists (select 1 from order_cart oc where oc.order_id = o.id)
  and ${NO_PAYMENT}`;

/** Of an order that a shopper placed: "running" = it may still get its payment record. */
export type OrderProgress = "finished" | "running" | "unfinished";

/** "running" until LEFT_AFTER_MS, then "unfinished". */
export const progressSince = (start: Date | string, now = Date.now()) =>
  now - new Date(start).getTime() < LEFT_AFTER_MS ? "running" : "unfinished";

/** Whether the shopper may be shown this order as placed. */
export async function orderProgress(
  container: MedusaContainer,
  orderId: string,
): Promise<OrderProgress> {
  const { rows } = await pgOf(container).raw(
    `select o.created_at from "order" o where o.id = ? and ${NO_PAYMENT}`,
    [orderId],
  );
  return rows[0] ? progressSince(rows[0].created_at as Date) : "finished";
}

/** Is this order unfinished? Not before LEFT_AFTER_MS: it may be a checkout under way. */
export async function isUnfinished(container: MedusaContainer, orderId: string, now = new Date()) {
  const { rows } = await pgOf(container).raw(
    `select 1 from "order" o where o.id = ? and o.created_at < ? and ${UNFINISHED}`,
    [orderId, new Date(now.getTime() - LEFT_AFTER_MS).toISOString()],
  );
  return rows.length > 0;
}

/** Unfinished orders placed in [since, until), newest first, at most `limit`; `count` is all. */
export async function unfinishedBetween(
  container: MedusaContainer,
  since: string,
  until: string,
  limit: number,
) {
  const { rows } = await pgOf(container).raw(
    `select o.id, o.display_id, o.created_at, count(*) over () as count
       from "order" o
      where o.created_at >= ? and o.created_at < ? and ${UNFINISHED}
      order by o.created_at desc
      limit ?`,
    [since, until, limit],
  );
  return {
    count: Number(rows[0]?.count ?? 0),
    orders: rows as { id: string; display_id: number; created_at: Date | string }[],
  };
}

/**
 * Links of a cart, or of its payment, to an order that does not exist, unless somebody may be paying
 * or has paid: such a payment holds its cart however old it is.
 */
const DEAD_LINKS = `
  select l.cart_id, l.order_id, l.created_at from (
    select cart_id, order_id, created_at from order_cart where deleted_at is null
    union all
    select cpc.cart_id, opc.order_id, opc.created_at
      from order_payment_collection opc
      join cart_payment_collection cpc on cpc.payment_collection_id = opc.payment_collection_id
     where opc.deleted_at is null and cpc.deleted_at is null) l
   where l.created_at < ?
     and not exists (select 1 from "order" o where o.id = l.order_id)
     and not exists (
       select 1 from cart_payment_collection cpc
         join payment_session ps on ps.payment_collection_id = cpc.payment_collection_id
        where cpc.cart_id = l.cart_id and cpc.deleted_at is null and ps.deleted_at is null
          and ps.provider_id not in (?, ?)
          and ps.status <> 'canceled'
          and (ps.status in ('authorized', 'captured')
               or ps.created_at > now() - interval '${PAYING_HOURS} hours'))`;

/**
 * Such a cart could never be ordered: Medusa answers with the order it points to, or refuses to
 * link its payment twice. Takes the links away under the cart's lock (the one a checkout holds),
 * together with the audit entry.
 */
async function removeDeadLinks(container: MedusaContainer, before: string) {
  const pg = pgOf(container);
  const { rows } = await pg.raw(
    `select cart_id from (${DEAD_LINKS}) d group by cart_id order by min(created_at) limit ?`,
    [before, ...OFFLINE, REPAIR_BATCH],
  );
  return removeDeadLinksOf(container, rows as { cart_id: string }[], before);
}

async function removeDeadLinksOf(
  container: MedusaContainer,
  carts: { cart_id: string }[],
  before: string,
) {
  const pg = pgOf(container);
  return each(container, carts, "cart", async ({ cart_id }) =>
    container.resolve(Modules.LOCKING).execute(
      cart_id,
      () =>
        pg.transaction(async (trx) => {
          const { rows: dead } = await trx.raw(
            `select distinct order_id from (${DEAD_LINKS}) d where cart_id = ?`,
            [before, ...OFFLINE, cart_id],
          );
          for (const { order_id } of dead as { order_id: string }[]) {
            for (const table of ["order_cart", "order_payment_collection"]) {
              await trx.raw(
                `update ${table} set deleted_at = now(), updated_at = now()
                  where order_id = ? and deleted_at is null`,
                [order_id],
              );
            }
            await recordAuditInTransaction(trx, {
              actor: SYSTEM,
              action: "cart.order_link_removed",
              entity_type: "cart",
              entity_id: cart_id,
              before: { order_id },
              source: "system",
            });
          }
          if (dead.length) {
            // Also the mark, if undoing left it: a marked cart skips the check of today's prices.
            await trx.raw(
              `update cart set completed_at = null, updated_at = now()
                where id = ? and completed_at is not null
                  and not exists (
                    select 1 from order_cart oc join "order" o on o.id = oc.order_id
                     where oc.cart_id = cart.id and oc.deleted_at is null)
                  and not exists (
                    select 1 from cart_payment_collection cpc
                      join order_payment_collection opc
                        on opc.payment_collection_id = cpc.payment_collection_id
                      join "order" o on o.id = opc.order_id
                     where cpc.cart_id = cart.id and cpc.deleted_at is null
                       and opc.deleted_at is null)`,
              [cart_id],
            );
          }
          return dead.length > 0;
        }),
      { timeout: 1 },
    ),
  );
}

/**
 * POST /store/carts/:id/complete: the next "Place order" works at once instead of after the job's
 * run (issue 2119). An order that is there and paid online, but without its payment, is finished
 * first, so core answers with a placed order. No waiting for LEFT_AFTER_MS: an order is there before
 * its links are, and an order that is being undone holds the cart's lock. A repair that fails
 * changes nothing: core answers as before, and the job tries again.
 */
export async function freeCartOfDeadLinks(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const cart = { cart_id: req.params.id! };
  const now = new Date().toISOString();
  await each(req.scope, [cart], "cart", async () => {
    const { rows } = await pgOf(req.scope).raw(
      `select 1 from (${DEAD_LINKS}) d where cart_id = ? limit 1`,
      [now, ...OFFLINE, cart.cart_id],
    );
    return rows.length > 0 && (await removeDeadLinksOf(req.scope, [cart], now)) > 0;
  });
  await each(
    req.scope,
    [cart],
    "payment",
    async () => (await finishPaidOrder(req.scope, { cartId: cart.cart_id })) === "repaired",
  );
  next();
}

async function releaseLostHolds(container: MedusaContainer, before: string) {
  const { rows } = await pgOf(container).raw(
    `select r.id, r.inventory_item_id from reservation_item r
      where r.created_at < ? and ${LOST_HOLD}
      order by r.created_at limit ?`,
    [before, REPAIR_BATCH],
  );
  return each(
    container,
    rows as { id: string; inventory_item_id: string }[],
    "stock",
    async (hold) => {
      const { result } = await releaseHoldWorkflow(container).run({
        input: { ...hold, actor: SYSTEM },
      });
      return result.released;
    },
  );
}

/** One after another; one that fails (its cart or product is in use) waits for the next run. */
async function each<T>(
  container: MedusaContainer,
  rows: T[],
  what: string,
  repair: (row: T) => Promise<boolean>,
) {
  let done = 0;
  for (const row of rows) {
    try {
      if (await repair(row)) done++;
    } catch (err) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`[unfinished orders] ${what} not tidied up, next run: ${(err as Error).name}`);
    }
  }
  return done;
}

export async function tidyUpUnfinished(container: MedusaContainer, now = new Date()) {
  const before = new Date(now.getTime() - LEFT_AFTER_MS).toISOString();
  return {
    carts: await removeDeadLinks(container, before),
    holds: await releaseLostHolds(container, before),
  };
}
