import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { completeCartWorkflowId } from "@medusajs/medusa/core-flows";
import { recordAuditInTransaction } from "../audit/record";
import { orderProgress } from "../unfinished-orders";
import { askGatewayDetail } from "./ask-gateway";
import { reopenInTurn } from "./failed-payment";
import { finishPaidOrder, type StartedPayment } from "./finish-paid-order";
import { gatewayConfig } from "./gateway-config";
import { sessionIdOf, type GatewayDetail } from "./gateway-provider";
import { GATEWAYS, panelReference, sameAmount, type GatewaySlug } from "./gateways";
import { orderedSince } from "./newer-order";
import {
  BKASH_LATE_MS,
  claimDue,
  inTransaction,
  nextStep,
  PLACE_MS,
  saveCheck,
  stillHeld,
  WINDOW_MS,
  type Change,
  type Claimed,
  type Db,
  type PaymentCheckRow,
} from "./payment-checks";
import { tellRefundNeeded } from "./refund-needed";

// The payment check job (issue 521, docs/architecture/payment-check.md): asks the gateway about
// every payment that was started, places the order when the money arrived and the order is missing,
// and tells staff about everything it cannot settle. It never takes, sends back or cancels money.

const BATCH = 50;
const RUN_MS = 4 * 60_000;
const PLACE_TRIES = 2;
/** After refused keys. bKash blocks an app that asks for more than two tokens an hour. */
const PAUSE_MS = 60 * 60_000;
const paused = new Map<GatewaySlug, number>();
/** For tests. */
export const resetPausedGateways = () => paused.clear();

/** What the shop knows about a payment, whether or not its session is still on a cart. */
type Standing = {
  /** Null when the session is gone. */
  session: string | null;
  /** bKash: an execute may have been sent (issues 1820, 1887). */
  noted: boolean;
  captured: boolean;
  returned: boolean;
  /** Staff were told to send it back (`tellRefundNeeded`). */
  told: boolean;
  /** The order of its cart, however that is paid. */
  order_id: string | null;
};

export async function standingOf(
  container: MedusaContainer,
  { reference, cart_id }: Pick<PaymentCheckRow, "reference" | "cart_id">,
): Promise<Standing> {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Db;
  const { rows } = await pg.raw(
    `select ps.status as session,
            coalesce(ps.data ->> 'executed' = 'true' or ps.data ->> 'execute_sent_at' is not null,
                     false) as noted,
            coalesce(m.taken > 0, false) as captured,
            coalesce(m.taken > 0 and m.returned >= m.taken, false) as returned,
            exists (select 1 from audit_entry e
                     where e.entity_type = 'payment' and e.entity_id = k.id
                       and e.action = 'payment.refund_needed' and e.deleted_at is null) as told,
            -- Either link is enough, as in hasOrder (lib/cart-owner.ts).
            (select o.id from "order" o
              where o.deleted_at is null and o.id in (
                select order_id from order_cart where cart_id = k.cart_id and deleted_at is null
                union
                select opc.order_id from order_payment_collection opc
                  join cart_payment_collection cpc
                    on cpc.payment_collection_id = opc.payment_collection_id
                 where cpc.cart_id = k.cart_id and cpc.deleted_at is null
                   and opc.deleted_at is null)
              limit 1) as order_id
       from (select ?::text as id, ?::text as cart_id) k
       left join payment_session ps on ps.id = k.id and ps.deleted_at is null
       left join lateral (
         select (select sum(c.amount) from capture c
                  where c.payment_id = p.id and c.deleted_at is null) as taken,
                (select coalesce(sum(r.amount), 0) from refund r
                  where r.payment_id = p.id and r.deleted_at is null) as returned
           from payment p where p.payment_session_id = k.id and p.deleted_at is null limit 1
       ) m on true`,
    [sessionIdOf(reference), cart_id],
  );
  return rows[0] as unknown as Standing;
}

/** What the gateway is asked with. Built from our row: the session may be gone. */
const askedWith = (row: PaymentCheckRow, noted: boolean): Record<string, unknown> => ({
  ...row.gateway_ids,
  ref: row.reference,
  amount: row.amount,
  executed: noted,
  // Nagad's own order id is the end of our reference.
  ...(row.gateway === "nagad" && { order_id: row.reference.slice(-20) }),
  // An execute can be sent just before a bKash id ends, and still be on its way after that.
  created_at: new Date(row.created_at.getTime() + BKASH_LATE_MS).toISOString(),
});
const gatewayOf = (slug: GatewaySlug) => GATEWAYS.find((g) => g.slug === slug)!;

/** Asks the gateway about a payment of the table; unknown when the shop has another mode now. */
export async function askAbout(
  container: MedusaContainer,
  row: PaymentCheckRow,
  noted: boolean,
  waitMs?: number,
): Promise<GatewayDetail> {
  const cfg = await gatewayConfig(row.gateway);
  if (cfg?.mode !== row.mode) return { said: "unknown", reason: "keys" };
  return askGatewayDetail(
    container,
    { provider_id: gatewayOf(row.gateway).provider_id, data: askedWith(row, noted) },
    waitMs,
  );
}
/**
 * What `savePaymentForOrder` needs when the session is gone. Null when the shop runs in another mode
 * than this payment: the gateway would answer about another account.
 */
export async function startedOf(
  container: MedusaContainer,
  row: PaymentCheckRow,
): Promise<StartedPayment | null> {
  if ((await gatewayConfig(row.gateway))?.mode !== row.mode) return null;
  return {
    provider_id: gatewayOf(row.gateway).provider_id,
    amount: row.amount,
    currency_code: "bdt",
    data: askedWith(row, (await standingOf(container, row)).noted),
  };
}
/** What the merchant panel shows for it. */
export const shownReference = (row: PaymentCheckRow) =>
  panelReference(row.gateway, askedWith(row, false));

/** How a gateway can be asked in the rest of this run. `stopped`: it gave no answer. */
type Reach = "yes" | "no" | "stopped";

async function checkOne(
  container: MedusaContainer,
  row: Claimed,
  reach: Reach,
): Promise<"keys" | "no_answer" | void> {
  const close = (state: PaymentCheckRow["state"]) => saveCheck(row, { state, next_check_at: null });
  const at = await standingOf(container, row);
  if (at.captured && at.order_id) return void (await close("settled"));
  if (at.told) return void (await close("paid_without_order"));
  if (at.returned) return void (await close("settled"));
  if (at.order_id && (await orderProgress(container, at.order_id)) === "running") {
    return void (await saveCheck(row, { next_check_at: new Date() }));
  }

  const cfg = await gatewayConfig(row.gateway);
  if (row.mode === "sandbox" && cfg?.mode === "live") return void (await close("not_paid"));

  const age = Date.now() - row.created_at.getTime();
  const noted = row.gateway === "bkash" && at.noted;
  const over = age >= (noted ? PLACE_MS + BKASH_LATE_MS : WINDOW_MS);
  if (reach !== "yes" || cfg?.mode !== row.mode) {
    if (over) await unclear(row);
    else if (reach === "stopped") await saveCheck(row, { next_check_at: new Date() });
    return;
  }

  const answered: Change = { asked: true, asks: row.asks + 1 };
  const later = () =>
    saveCheck(row, { ...answered, next_check_at: nextStep(row.gateway, row.created_at) });
  const said = await askAbout(container, row, noted);
  if (said.said === "unknown") {
    const own = said.reason === "unclear";
    if (over) await unclear(row, own ? answered : {});
    else if (own) await later();
    // No answer: the row keeps its ten minutes, so it is not the first in the queue again.
    return said.reason === "unclear" ? undefined : said.reason;
  }
  if (said.said === "not_paid") {
    if (over) await saveCheck(row, { ...answered, state: "not_paid", next_check_at: null });
    else await later();
    return;
  }
  // Another amount or currency: never placed, and staff read the amount in the merchant panel.
  const amount = said.said === "mismatch" ? "?" : row.amount;

  if (at.order_id && row.cart_id) {
    const repaired = await finishPaidOrder(container, {
      cartId: row.cart_id,
      sessionId: sessionIdOf(row.reference),
    });
    if (repaired === "repaired" || repaired === "complete") {
      return void (await saveCheck(row, { ...answered, state: "settled", next_check_at: null }));
    }
    if (repaired === "staff") return unclear(row, answered, at.order_id);
    if (repaired === "not_for_order") return tell(container, row, at, amount, answered);
    // The order may need this money: a person decides, never "refund needed".
    if (said.said === "mismatch" && repaired !== "no_order") {
      return unclear(row, answered, at.order_id);
    }
    if (repaired !== "no_order") {
      return void (over ? await unclear(row, answered, at.order_id) : await later());
    }
  }
  if (
    said.said === "paid" &&
    at.session &&
    row.cart_id &&
    (await mayPlace(container, row, row.cart_id, age))
  ) {
    return place(container, row, row.cart_id);
  }
  return tell(container, row, at, amount, answered);
}

async function mayPlace(container: MedusaContainer, row: Claimed, cartId: string, age: number) {
  if (age >= PLACE_MS || row.place_tries >= PLACE_TRIES) return false;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "cart",
    fields: ["id", "total"],
    filters: { id: cartId },
  });
  const total = (data[0] as { total?: unknown } | undefined)?.total;
  if (total === undefined || !sameAmount(Number(total), row.amount)) return false;
  return !(await orderedSince(sessionIdOf(row.reference)));
}

/**
 * Completes the cart, as the shopper's return and a notification do; it asks the gateway again and
 * takes the cart's lock itself. Failed: the row keeps its ten minutes and is tried once more.
 */
async function place(container: MedusaContainer, row: Claimed, cartId: string) {
  // First, so a server that stops while completing counts as a try too.
  if (!(await saveCheck(row, { place_tries: row.place_tries + 1 }))) return;
  // Medusa refuses a session whose last check failed, although it was paid after all.
  await reopenInTurn(container, cartId);
  // Replaced while this waited for the turn: the cart now holds a payment the shopper has yet to
  // approve, and completing would use that one. The next run decides about this one.
  if (!(await standingOf(container, row)).session) return;
  await container
    .resolve(Modules.WORKFLOW_ENGINE)
    .run(completeCartWorkflowId, { input: { id: cartId }, throwOnError: false });
  const at = await standingOf(container, row);
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  if (at.captured && at.order_id) {
    await saveCheck(row, { state: "settled", next_check_at: null, asked: true });
    logger.info(`[payment check] ${row.gateway}: order placed, reference ${row.reference}`);
  } else {
    logger.warn(
      `[payment check] ${row.gateway}: paid, but the order was not placed at try ` +
        `${row.place_tries + 1}, reference ${row.reference}`,
    );
  }
}

/**
 * Tells staff that the shop holds this money. Under the cart's lock, which Medusa holds while it
 * places an order, and looked at again there: never both an order and this entry.
 */
async function tell(
  container: MedusaContainer,
  row: Claimed,
  before: Standing,
  amount: string,
  answered: Change,
) {
  const work = async () => {
    if (!(await stillHeld(row))) return;
    const at = await standingOf(container, row);
    const settled = at.returned || (at.captured && at.order_id);
    // An order that came in the meantime: looked at in the next run.
    if (!settled && at.order_id !== before.order_id) return;
    if (!settled) {
      const told = await tellRefundNeeded({
        gateway: row.gateway,
        ref: row.reference,
        reference: shownReference(row),
        amount,
        cart_id: row.cart_id ?? undefined,
      });
      // Not written: the next run does both.
      if (!told) return;
    }
    await saveCheck(row, {
      ...answered,
      state: settled ? "settled" : "paid_without_order",
      next_check_at: null,
    });
  };
  if (!row.cart_id) return work();
  await container.resolve(Modules.LOCKING).execute(row.cart_id, work, { timeout: 5 });
}

/**
 * Nobody knows whether the shop holds this money, or (`orderId`) whether the order that is there
 * needs it. Staff look in the merchant panel. The entry stops no order.
 */
const unclear = (row: Claimed, change: Change = {}, orderId?: string) =>
  inTransaction(async (trx) => {
    if (!(await saveCheck(row, { ...change, state: "unclear", next_check_at: null }, trx))) return;
    await recordAuditInTransaction(trx, {
      actor: { user_id: null, role: null },
      action: "payment.unclear",
      entity_type: "payment",
      entity_id: sessionIdOf(row.reference),
      after: {
        gateway: row.gateway,
        reference: shownReference(row),
        amount: row.amount,
        ...(row.cart_id && { cart_id: row.cart_id }),
        ...(orderId && { order_id: orderId }),
      },
      source: "system",
    });
  });

async function checkGateway(container: MedusaContainer, slug: GatewaySlug, until: number) {
  const rows = await claimDue(slug, BATCH);
  let reach: Reach = (paused.get(slug) ?? 0) > Date.now() ? "no" : "yes";
  for (const [i, row] of rows.entries()) {
    if (Date.now() > until) {
      for (const left of rows.slice(i)) await saveCheck(left, { next_check_at: new Date() });
      return;
    }
    try {
      const failed = await checkOne(container, row, reach);
      if (failed === "keys") {
        reach = "no";
        paused.set(slug, Date.now() + PAUSE_MS);
      } else if (failed) reach = "stopped";
    } catch (err) {
      // Its ten minutes stay, then it is tried again. Not the message: it can hold customer data.
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(
          `[payment check] ${slug}: failed, reference ${row.reference}: ${(err as Error).name}`,
        );
    }
  }
}

/** One run. Each gateway is asked one question at a time; a slow one does not hold up the others. */
export async function checkPayments(container: MedusaContainer) {
  const until = Date.now() + RUN_MS;
  await Promise.all(GATEWAYS.map((g) => checkGateway(container, g.slug, until)));
}
