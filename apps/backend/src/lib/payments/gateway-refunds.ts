import { createHash } from "node:crypto";
import { container as appContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { sessionIdOf } from "./gateway-provider";

// What the shop knows about each refund it asked a gateway to send. No table of its own: the
// record is Medusa's `refund` row (one per attempt; a failed attempt stays as a soft-deleted
// row), and what the gateway said is kept under `metadata.gateway` of that row. It is written
// with the payment locked, so two refunds of one payment never read or write it at once.

/**
 * - `sending`: asked, no outcome recorded yet (only seen later if the process died meanwhile).
 * - `sent`: the gateway confirmed it.
 * - `unknown`: the gateway did not answer; the money may or may not have moved.
 * - `not_sent`: the gateway refused, or was later found never to have received it.
 * - `settled`: was `unknown`, and a later refund of the same amount was found to be this one.
 */
export type RefundState = "sending" | "sent" | "unknown" | "not_sent" | "settled";

export type GatewayRefund = {
  state: RefundState;
  /** Ours, sent to the gateway with the request; the same when an unknown one is retried. */
  request_id: string;
  /** "150.00" */
  amount: string;
  detail?: string;
  /** What the gateway returned for a sent refund (its own reference). */
  [key: string]: unknown;
};

export type RefundRow = {
  id: string;
  idempotency_key: string | null;
  /** "150.00" */
  amount: string;
  /** A failed attempt: Medusa soft-deletes its row. */
  deleted: boolean;
  gateway: GatewayRefund | null;
};

/** Another refund of the same payment held the lock for too long; nothing was sent. */
export class RefundBusy extends MedusaError {
  constructor() {
    super(
      MedusaError.Types.CONFLICT,
      "Another refund of this payment is still being sent. Nothing was sent; try again shortly. / " +
        "এই পেমেন্টের আরেকটি রিফান্ড এখনো পাঠানো হচ্ছে। কিছু পাঠানো হয়নি; একটু পরে আবার চেষ্টা করুন।",
    );
  }
}

type Knex = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  transaction: <T>(fn: (trx: Knex) => Promise<T>) => Promise<T>;
};
const pg = () => appContainer.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Knex;

/** Our id for a refund request at the gateway: letters and digits, 25 long, fixed per key. */
export const refundRequestId = (key: string) =>
  "R" + createHash("sha256").update(key).digest("hex").slice(0, 24).toUpperCase();

/** How long a refund waits for another refund of the same payment to finish. */
const LOCK_WAIT = "20s";

/**
 * Runs `fn` while holding this payment's refund lock (a Postgres advisory lock, held by one
 * connection for the length of `fn`, gateway call included). A second refund of the same
 * payment waits; if the first takes too long the second is refused, nothing sent.
 */
export async function withRefundLock<T>(reference: string, fn: () => Promise<T>): Promise<T> {
  return pg().transaction(async (trx) => {
    try {
      await trx.raw(`set local lock_timeout = '${LOCK_WAIT}'`);
      await trx.raw(
        `select pg_advisory_xact_lock(hashtext('technova.gateway_refund'), hashtext(?))`,
        [reference],
      );
    } catch {
      throw new RefundBusy();
    }
    return fn();
  });
}

/** Every refund attempt of the payment with this reference, failed ones included, oldest first. */
export async function refundRows(reference: string): Promise<RefundRow[]> {
  const { rows } = await pg().raw(
    `select r.id, r.idempotency_key, round(r.amount, 2)::text as amount,
            r.deleted_at is not null as deleted, r.metadata -> 'gateway' as gateway
       from refund r join payment p on p.id = r.payment_id
      where p.payment_session_id = ?
      order by r.created_at, r.id`,
    [sessionIdOf(reference)],
  );
  return rows as RefundRow[];
}

/** Writes what the gateway said onto the attempt's row (also when the row is soft-deleted). */
export async function markRefund(id: string, gateway: GatewayRefund) {
  await pg().raw(
    `update refund
        set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('gateway', ?::jsonb)
      where id = ?`,
    [JSON.stringify(gateway), id],
  );
}

/**
 * Middleware for `POST /admin/payments/:id/refund`: one refund request of a payment at a time,
 * from the first check to the last write. Medusa's refund flow also changes the order after the
 * provider has sent the money; two requests at the same moment made the second fail there, with
 * its refund already sent. The lock is held until the response is finished.
 */
export function oneRefundAtATime(
  req: { originalUrl: string },
  res: { once: (event: "close", fn: () => void) => unknown },
  next: (err?: unknown) => void,
) {
  const paymentId = /\/payments\/([^/?]+)\/refund/.exec(req.originalUrl)?.[1] ?? "";
  let locked = false;
  pg()
    .transaction(async (trx) => {
      await trx.raw(`set local lock_timeout = '${LOCK_WAIT}'`);
      await trx.raw(
        `select pg_advisory_xact_lock(hashtext('technova.refund_request'), hashtext(?))`,
        [paymentId],
      );
      locked = true;
      await new Promise<void>((done) => {
        res.once("close", done);
        next();
      });
    })
    .catch((err) => {
      if (locked) return; // the response is already on its way
      void err;
      next(new RefundBusy());
    });
}
