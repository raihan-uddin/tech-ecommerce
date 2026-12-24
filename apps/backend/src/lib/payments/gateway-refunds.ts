import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { container as appContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { gatewayConfig } from "./gateway-config";
import { sessionIdOf } from "./gateway-provider";
import { GATEWAYS, isGatewayProvider, panelReference, sameAmount } from "./gateways";

// What the shop knows about each refund it asked a gateway to send. No table of its own: the
// record is Medusa's `refund` row (one per attempt; a failed attempt stays as a soft-deleted
// row), and what the gateway said is kept under `metadata.gateway` of that row and nowhere else
// (docs/architecture/data-model.md). The amount is the row's own. It is written with the payment
// locked, so two refunds of one payment never read or write it at once.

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
  detail?: string;
  /** What the gateway returned for a sent refund (its own reference). */
  [key: string]: unknown;
};

export type RefundRow = {
  id: string;
  payment_id: string;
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
      // Not CONFLICT: Medusa replaces the text of a conflict with its own.
      MedusaError.Types.NOT_ALLOWED,
      "Another refund of this payment is still being sent. Nothing was sent; try again shortly. / " +
        "এই পেমেন্টের আরেকটি রিফান্ড এখনো পাঠানো হচ্ছে। কিছু পাঠানো হয়নি; একটু পরে আবার চেষ্টা করুন।",
    );
  }
}

// --- Staff approval ----------------------------------------------------------------------
// No refund happens by itself (owner, 24 Dec 2026): each one is checked and approved by staff.
// Medusa also calls the payment provider's `refundPayment` from its own workflows (undoing a
// cart whose order could not be created, cancelling an order), and nothing in that call says who
// asked. So the proof travels beside it: the refund route, and only it, runs its handler with an
// approval for one payment and one amount. It is in the request's async context, which a job, a
// webhook, a subscriber or another request never has; without it the provider does nothing.

type RefundApproval = { payment_id: string; amount: unknown; used: boolean };
const approvals = new AsyncLocalStorage<RefundApproval>();

/**
 * Last middleware of `POST /admin/payments/:id/refund`, after the `refunds.create` check: this
 * signed-in staff member approves this amount of this payment. An API key is not a person, and a
 * request that names no amount approves none. The approval ends with the response, so work the
 * request leaves running in the background cannot use it later.
 */
export function approveRefund(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const auth = (req as AuthenticatedMedusaRequest).auth_context;
  if (auth?.actor_type !== "user" || !auth.actor_id) return next();
  const amount = (req.body as { amount?: unknown } | undefined)?.amount;
  const approval: RefundApproval = { payment_id: req.params.id!, amount, used: false };
  res.once("close", () => {
    approval.used = true;
  });
  approvals.run(approval, () => next());
}

/** True once per approval, for exactly the payment and amount staff approved. */
export function takeRefundApproval(paymentId: string | undefined, amount: string): boolean {
  const approval = approvals.getStore();
  if (!approval || approval.used || !paymentId) return false;
  if (approval.payment_id !== paymentId || !sameAmount(approval.amount, amount)) return false;
  approval.used = true;
  return true;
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
    `select r.id, r.payment_id, r.idempotency_key, round(r.amount, 2)::text as amount,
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
 * True when the payment with this reference was captured. Whatever undoes such a payment goes
 * through `refundPayment`, which says itself that staff must refund the money.
 */
export async function hasCapturedPayment(reference: string): Promise<boolean> {
  const { rows } = await pg().raw(
    `select 1 from payment p join capture c on c.payment_id = p.id
      where p.payment_session_id = ? and c.deleted_at is null limit 1`,
    [sessionIdOf(reference)],
  );
  return rows.length > 0;
}

/** The same amount of the same payment again this soon is a double click, not a second refund. */
const REPEAT_MS = 60_000;

/**
 * True when this request repeats a refund: another one of a gateway payment was made while it
 * waited (a double click, or two staff members who both saw the money as not refunded), or one
 * of the same amount in the last minute. Refused and unknown refunds are not live rows, so
 * trying those again is never a repeat.
 */
async function repeatsRefund(paymentId: string, amount: unknown, arrived: Date) {
  const { rows } = await pg().raw(
    `select p.provider_id, round(r.amount, 2)::text as amount, r.updated_at > ? as meanwhile
       from refund r join payment p on p.id = r.payment_id
      where r.payment_id = ? and r.deleted_at is null and r.updated_at > ?`,
    [arrived, paymentId, new Date(arrived.getTime() - REPEAT_MS)],
  );
  return rows.some(
    (r) =>
      isGatewayProvider(r.provider_id) &&
      (r.meanwhile === true || sameAmount(amount, String(r.amount))),
  );
}

const REFUND_REPEATED =
  "Another refund of this payment was just made, so this one was not sent or recorded. Reload the order and check. If you really mean a second refund, wait a minute and try again. / " +
  "এই পেমেন্টের একটি রিফান্ড এইমাত্র করা হয়েছে, তাই এটি পাঠানো বা রেকর্ড করা হয়নি। অর্ডারটি রিলোড করে দেখুন। সত্যিই আরেকটি রিফান্ড দিতে চাইলে এক মিনিট পরে আবার চেষ্টা করুন।";

/**
 * Middleware for `POST /admin/payments/:id/refund`: one refund request of a payment at a time,
 * from the first check to the last write. Medusa's refund flow also changes the order after the
 * provider has sent the money; two requests at the same moment made the second fail there, with
 * its refund already sent. The lock is held until the response is finished. A request that turns
 * out to repeat the one before it is refused (`repeatsRefund`).
 */
export function oneRefundAtATime(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  // The decoded route parameter, as the approval and Medusa's handler read it: one payment is
  // one lock however its id is written in the address. Anything that is no id stops here.
  const paymentId = req.params.id ?? "";
  if (!/^\w+$/.test(paymentId)) {
    return next(new MedusaError(MedusaError.Types.NOT_FOUND, "Payment not found"));
  }
  const arrived = new Date();
  let locked = false;
  pg()
    .transaction(async (trx) => {
      await trx.raw(`set local lock_timeout = '${LOCK_WAIT}'`);
      await trx.raw(
        `select pg_advisory_xact_lock(hashtext('technova.refund_request'), hashtext(?))`,
        [paymentId],
      );
      const { amount } = (req.body ?? {}) as { amount?: unknown };
      const repeated = await repeatsRefund(paymentId, amount, arrived);
      locked = true;
      if (repeated) {
        res
          .status(409)
          .json({ type: "not_allowed", code: "refund_repeated", message: REFUND_REPEATED });
        return;
      }
      await new Promise<void>((done) => {
        res.once("close", done);
        next();
      });
    })
    .catch(() => {
      if (!locked) next(new RefundBusy()); // otherwise the response is already on its way
    });
}

/** True while the refunds staff approve for this provider are sent through the gateway's API. */
async function refundsByApi(providerId: unknown) {
  const gateway = GATEWAYS.find((g) => g.provider_id === providerId);
  return !!gateway && (await gatewayConfig(gateway.slug))?.values.refund_api === "on";
}

/** The order's captured gateway payments whose refunds staff send from the merchant panel. */
export async function refundsByHand(orderId: string) {
  const { rows } = await pg().raw(
    `select p.provider_id, p.data
       from order_payment_collection opc
       join payment p on p.payment_collection_id = opc.payment_collection_id
      where opc.order_id = ? and opc.deleted_at is null and p.deleted_at is null
        and p.captured_at is not null
      order by p.created_at`,
    [orderId],
  );
  const payments: { gateway: string; reference: string }[] = [];
  for (const { provider_id, data } of rows) {
    const gateway = GATEWAYS.find((g) => g.provider_id === provider_id);
    if (!gateway || (await refundsByApi(provider_id))) continue;
    payments.push({
      gateway: gateway.name,
      reference: panelReference(gateway.slug, (data ?? {}) as Record<string, unknown>),
    });
  }
  return payments;
}

/** What staff read when they cancel an order that still holds money, and what to do next. */
export const MONEY_NOT_REFUNDED =
  "This order is paid and the money is not refunded yet. First refund the payment on the order (for cash: give it back and record the refund), then cancel the order. / " +
  "এই অর্ডারের টাকা নেওয়া হয়েছে এবং এখনো রিফান্ড করা হয়নি। আগে অর্ডারের পেমেন্টটি রিফান্ড করুন (নগদ হলে টাকা ফেরত দিয়ে রিফান্ডটি রেকর্ড করুন), তারপর অর্ডার বাতিল করুন।";

/**
 * True while the order holds money: captured, by any payment method, and not refunded in full.
 * A refund still being sent (`pending`) does not count as done.
 */
export async function orderHoldsMoney(orderId: string): Promise<boolean> {
  const { rows } = await pg().raw(
    `select 1
       from order_payment_collection opc
       join payment p on p.payment_collection_id = opc.payment_collection_id
      where opc.order_id = ? and opc.deleted_at is null and p.deleted_at is null
        and round(coalesce((select sum(c.amount) from capture c
                      where c.payment_id = p.id and c.deleted_at is null), 0), 2)
          > round(coalesce((select sum(r.amount) from refund r
                      where r.payment_id = p.id and r.deleted_at is null
                        and r.status <> 'pending'), 0), 2)
      limit 1`,
    [orderId],
  );
  return rows.length > 0;
}

/**
 * Middleware for `POST /admin/orders/:id/cancel`, inside the order's lock: 409 while the order
 * holds money. Cancelling never refunds: staff refund first (sent by the gateway, or given back
 * by hand and recorded), then cancel. The cancel workflow checks again itself, for every caller
 * (workflows/orders/cancel-guard.ts).
 */
export async function refuseCancelWithCapturedMoney(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (!(await orderHoldsMoney(req.params.id!))) return next();
  res.status(409).json({
    type: "not_allowed",
    code: "order_has_captured_money",
    message: MONEY_NOT_REFUNDED,
  });
}

/**
 * Middleware for `POST /admin/payments/:id/refund`, inside the order's lock: 409 before anything
 * is sent or recorded when the order is cancelled. Medusa would refund first and only then
 * refuse to write it on the order.
 */
export async function refuseRefundOfCancelledOrder(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const { rows } = await pg().raw(
    `select p.provider_id
       from payment p
       join order_payment_collection opc on opc.payment_collection_id = p.payment_collection_id
       join "order" o on o.id = opc.order_id
      where p.id = ? and opc.deleted_at is null and o.status = 'canceled'`,
    [req.params.id!],
  );
  if (!isGatewayProvider(rows[0]?.provider_id)) return next();
  res.status(409).json({
    type: "not_allowed",
    code: "order_canceled",
    message:
      "This order is cancelled, so nothing was sent or recorded. Send the refund from the gateway's merchant panel. / " +
      "এই অর্ডার বাতিল করা হয়েছে, তাই কিছু পাঠানো বা রেকর্ড করা হয়নি। গেটওয়ের মার্চেন্ট প্যানেল থেকে রিফান্ড পাঠান।",
  });
}
