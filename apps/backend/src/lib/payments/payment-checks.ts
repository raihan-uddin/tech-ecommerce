import { container as appContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type { PaymentCheckState } from "../../modules/integrations/models/payment-check";
import type IntegrationsModuleService from "../../modules/integrations/service";
import type { GatewaySlug } from "./gateways";

// The table `payment_check` (issue 521): every read and write of it is here. What the rows are for
// and how they are used: docs/architecture/payment-check.md.

export type PaymentCheckRow = {
  id: string;
  gateway: GatewaySlug;
  mode: "sandbox" | "live";
  /** Our session's own id without its prefix. */
  reference: string;
  cart_id: string | null;
  /** "5120.00" */
  amount: string;
  gateway_ids: Record<string, string>;
  state: PaymentCheckState;
  asks: number;
  place_tries: number;
  created_at: Date;
  emailed_at: Date | null;
};
/** A row this run holds. `leased`: as text, because a JavaScript Date loses the microseconds. */
export type Claimed = PaymentCheckRow & { leased: string };

export type Db = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};
const pg = () =>
  appContainer.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Db & {
    transaction: <T>(fn: (trx: Db) => Promise<T>) => Promise<T>;
  };
export const inTransaction = <T>(fn: (trx: Db) => Promise<T>) => pg().transaction(fn);

const COLUMNS = `id, gateway, mode, reference, cart_id, round(amount, 2)::text as amount, gateway_ids,
  state, asks, place_tries, created_at, emailed_at`;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The job places an order this long after the payment was started; later staff call first. */
export const PLACE_MS = 24 * HOUR;
/** A bKash id lives 24 hours, and an execute sent just before can still be on its way. */
export const BKASH_LATE_MS = 10 * MINUTE;
export const WINDOW_MS = 72 * HOUR;
/** Minutes after its start at which a payment is asked about. */
const STEPS = [5, 15, 30, 60, 3 * 60, 12 * 60, 24 * 60, 48 * 60, 72 * 60];

/** The first step after `now`; the last one once all have passed. */
export function nextStep(gateway: GatewaySlug, startedAt: Date, now = Date.now()): Date {
  const times = STEPS.map((m) => {
    const late = gateway === "bkash" && m === 24 * 60 ? BKASH_LATE_MS : 0;
    return startedAt.getTime() + m * MINUTE + late;
  });
  return new Date(times.find((t) => t > now) ?? times.at(-1)!);
}

/** What the gateway is asked by later. SSLCOMMERZ has none: it is asked by our reference. */
const KEPT_IDS = ["payment_id", "payment_ref_id", "account"];

/** Written when a payment starts. Throws when it is not written: then nobody may pay it. */
export async function startCheck(payment: {
  gateway: GatewaySlug;
  mode: "sandbox" | "live";
  reference: string;
  amount: string;
  /** What the gateway answered; only its ids are kept. */
  data: Record<string, unknown>;
}) {
  const { data, ...row } = payment;
  const { rows } = await pg().raw(
    `select cpc.cart_id from payment_session ps
       join cart_payment_collection cpc on cpc.payment_collection_id = ps.payment_collection_id
      where ps.id = ? and ps.deleted_at is null and cpc.deleted_at is null limit 1`,
    [`payses_${row.reference}`],
  );
  await appContainer.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE).startPaymentCheck({
    ...row,
    cart_id: rows[0]?.cart_id ?? null,
    gateway_ids: Object.fromEntries(
      KEPT_IDS.filter((k) => typeof data[k] === "string").map((k) => [k, data[k]]),
    ),
    next_check_at: nextStep(row.gateway, new Date()),
  });
}

/**
 * The rows that are due, now held by this run for ten minutes: another worker leaves them alone,
 * and they are asked about again when this one stops.
 */
export async function claimDue(gateway: GatewaySlug, limit: number): Promise<Claimed[]> {
  const { rows } = await pg().raw(
    `with due as materialized (
       select id from payment_check
        where next_check_at <= now() and deleted_at is null and gateway = ?
        order by next_check_at limit ? for update skip locked),
     held as (
       update payment_check p
          set next_check_at = now() + interval '10 minutes', updated_at = now()
         from due where p.id = due.id
       returning p.*)
     select ${COLUMNS}, next_check_at::text as leased from held order by created_at`,
    [gateway, limit],
  );
  return rows as unknown as Claimed[];
}

export type Change = {
  state?: PaymentCheckState;
  /** Null for a final state. Left out: the row keeps its ten minutes. */
  next_check_at?: Date | null;
  asks?: number;
  place_tries?: number;
  /** The gateway answered. */
  asked?: boolean;
};

/** Saves what became of a row. False when this run no longer holds it: then nothing is written. */
export async function saveCheck(row: Claimed, change: Change, db: Db = pg()): Promise<boolean> {
  const sets = ["updated_at = now()"];
  const bindings: unknown[] = [];
  for (const key of ["state", "next_check_at", "asks", "place_tries"] as const) {
    const value = change[key];
    if (value === undefined) continue;
    sets.push(`${key} = ?`);
    bindings.push(value instanceof Date ? value.toISOString() : value);
  }
  if (change.asked) sets.push("last_asked_at = now()");
  const { rows } = await db.raw(
    `update payment_check set ${sets.join(", ")}
      where id = ? and next_check_at = ?::timestamptz and deleted_at is null
     returning id`,
    [...bindings, row.id, row.leased],
  );
  return rows.length > 0;
}

/** Is the row still this run's own? */
export async function stillHeld(row: Claimed): Promise<boolean> {
  const { rows } = await pg().raw(
    `select 1 from payment_check
      where id = ? and next_check_at = ?::timestamptz and deleted_at is null`,
    [row.id, row.leased],
  );
  return rows.length > 0;
}

/** The row of a payment, for staff who close its entry when the session is gone. */
export async function checkOf(reference: string): Promise<PaymentCheckRow | null> {
  const { rows } = await pg().raw(
    `select ${COLUMNS} from payment_check where reference = ? and deleted_at is null`,
    [reference],
  );
  return (rows[0] as unknown as PaymentCheckRow | undefined) ?? null;
}

const FOR_STAFF = `state in ('paid_without_order', 'unclear')`;

/** Payments staff have not had their email about, oldest first. */
export async function toEmail(limit: number): Promise<PaymentCheckRow[]> {
  const { rows } = await pg().raw(
    `select ${COLUMNS} from payment_check
      where ${FOR_STAFF} and emailed_at is null and deleted_at is null
      order by created_at limit ?`,
    [limit],
  );
  return rows as unknown as PaymentCheckRow[];
}
/** Those of them whose entry nobody has closed yet. */
export async function stillOpen(ids: string[]): Promise<PaymentCheckRow[]> {
  const { rows } = await pg().raw(
    `select ${COLUMNS} from payment_check c where c.id = any(?) and c.deleted_at is null
        and not exists (
          select 1 from audit_entry s
           where s.entity_type = 'payment' and s.entity_id = 'payses_' || c.reference
             and s.action in ('payment.unclear_settled', 'payment.refund_needed_settled')
             and s.deleted_at is null)
      order by c.created_at`,
    [ids],
  );
  return rows as unknown as PaymentCheckRow[];
}
export const markEmailed = (ids: string[]) =>
  pg().raw(`update payment_check set emailed_at = now() where id = any(?)`, [ids]);

/** An unclear row `c` that needs nobody any more. */
const CLOSED = `(exists (
          -- Saved since: the payment shows by itself what is left to do.
          select 1 from payment p
           where p.payment_session_id = 'payses_' || c.reference and p.deleted_at is null) or (
          select bool_or(s.action = 'payment.unclear_done'
                         or s.action = 'payment.unclear_settled'
                            and coalesce(s.after ->> 'outcome', '') not in ('send_back', 'by_hand'))
                 -- Money that came later has an entry of its own, which staff closed instead.
                 or bool_or(s.action = 'payment.refund_needed_settled')
                    and not bool_or(s.action = 'payment.unclear_settled')
            from audit_entry s
           where s.entity_type = 'payment' and s.entity_id = 'payses_' || c.reference
             and s.deleted_at is null))`;

/**
 * Deletes closed rows last changed before `before`; the number deleted. Kept: one staff have not
 * had their email about, and an unclear one whose entry is still open.
 */
export async function pruneChecks(before: Date): Promise<number> {
  const { rows } = await pg().raw(
    `delete from payment_check c
      where c.state <> 'waiting' and c.updated_at < ?
        and not (c.${FOR_STAFF} and c.emailed_at is null)
        and (c.state <> 'unclear' or ${CLOSED})
     returning c.id`,
    [before.toISOString()],
  );
  return rows.length;
}

/**
 * Whether an online payment of this customer's carts and orders may still turn out paid, also one
 * that is off its cart: Medusa deletes that session, but the shopper may still have the gateway's
 * page open. `waiting`: no clear answer yet, started less than `hours` ago. `unclear`: nobody could
 * say, and staff have not closed it. `on`: inside a transaction, as the erase needs it.
 */
export async function mayBePaid(
  customerId: string,
  hours: number,
  on: Db = pg(),
): Promise<{ waiting: boolean; unclear: boolean }> {
  const { rows } = await on.raw(
    `select coalesce(bool_or(c.state = 'waiting'
                             and c.created_at > now() - make_interval(hours => ?::int)), false) as waiting,
            coalesce(bool_or(c.state = 'unclear' and ${CLOSED} is not true), false) as unclear
       from payment_check c
      where c.deleted_at is null and c.state in ('waiting', 'unclear') and c.cart_id in (
        select id from cart where customer_id = ?
        union
        select oc.cart_id from order_cart oc join "order" o on o.id = oc.order_id
         where o.customer_id = ? and oc.deleted_at is null)`,
    [hours, customerId, customerId],
  );
  return rows[0] as { waiting: boolean; unclear: boolean };
}

/** For the daily log line: payments of each gateway that ended since then or still wait. */
export async function checkCounts(since: Date) {
  const { rows } = await pg().raw(
    `select gateway, state, count(*)::int as count from payment_check
      where deleted_at is null and (state = 'waiting' or updated_at >= ?)
      group by gateway, state order by gateway, state`,
    [since.toISOString()],
  );
  return rows as { gateway: string; state: PaymentCheckState; count: number }[];
}
