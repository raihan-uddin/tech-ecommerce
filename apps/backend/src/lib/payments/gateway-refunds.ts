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
import { atMost, onePerKey } from "../at-most";
import { ConnectorBusyError } from "../connector-lock";
import {
  GATEWAYS,
  isGatewayProvider,
  panelReference,
  sameAmount,
  type GatewaySlug,
} from "./gateways";

// What the shop knows about each refund it asked a gateway to send. No table of its own: the
// record is Medusa's `refund` row (one per attempt; a failed attempt stays as a soft-deleted
// row), and what the gateway said is kept under `metadata.gateway` of that row and nowhere else
// (docs/architecture/data-model.md). The amount is the row's own. It is written with the payment
// locked, so two refunds of one payment never read or write it at once.

/**
 * - `sending`: asked, no outcome recorded yet (only seen later if the process died meanwhile).
 * - `sent`: the gateway confirmed it.
 * - `unknown`: the gateway did not answer; the money may or may not have moved.
 * - `not_sent`: the gateway refused, or staff looked in the merchant panel and it is not there.
 * - `settled`: was `unknown`, and is recorded as another refund, found by the shop or by staff.
 */
export type RefundState = "sending" | "sent" | "unknown" | "not_sent" | "settled";

export type GatewayRefund = {
  state: RefundState;
  /** Ours, sent to the gateway with the request; the same when an unknown one is retried. */
  request_id: string;
  detail?: string;
  /** When staff answered that it was not sent (ISO time). */
  answered_at?: string;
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

/** Refund pressed again can send the money a second time while `refund_api` is on. */
const PAID_BACK_EN =
  "Did the customer pay online, and did you already give this money back another way? Then do not press Refund yet: it can send the money a second time. First make sure that “Send approved refunds through …” is Off for this gateway (Settings → Business & legal → Integrations) and saved. Refund then only records it. In every other case:";
const PAID_BACK_BN =
  "গ্রাহক কি অনলাইনে পেমেন্ট করেছিলেন, আর আপনি আগেই অন্যভাবে টাকা ফেরত দিয়েছেন? তাহলে এখনই Refund চাপবেন না: টাকা দ্বিতীয়বার চলে যেতে পারে। আগে Settings → Business & legal → ইন্টিগ্রেশন ট্যাবে এই গেটওয়ের “অনুমোদিত রিফান্ড … পাঠান” বন্ধ করে সেভ করুন (আগে থেকে বন্ধ থাকলে কিছু করতে হবে না)। এরপর Refund চাপলে শুধু রেকর্ড হবে। অন্য সব ক্ষেত্রে:";

/** Refunds of other payments were first; this one was never started. */
const OTHERS_FIRST =
  `Refunds of other payments are still being sent. Nothing was refunded now: nothing was sent from here or recorded. ${PAID_BACK_EN} try again shortly. / ` +
  `অন্য পেমেন্টের রিফান্ড এখনো পাঠানো হচ্ছে। আপনার অনুরোধে এখন কোনো রিফান্ড হয়নি: এখান থেকে কোনো টাকা পাঠানো হয়নি, কিছু রেকর্ডও হয়নি। ${PAID_BACK_BN} একটু পরে আবার চেষ্টা করুন।`;

/** The gateway's keys were being changed (`whileNoRefundIsOpen`); this one was never sent. */
const KEYS_FIRST =
  `The keys of this payment gateway are being changed right now. Nothing was refunded now: nothing was sent from here or recorded. ${PAID_BACK_EN} try again shortly. / ` +
  `এই পেমেন্ট গেটওয়ের API কীগুলো এখন বদলানো হচ্ছে। আপনার অনুরোধে এখন কোনো রিফান্ড হয়নি: এখান থেকে কোনো টাকা পাঠানো হয়নি, কিছু রেকর্ডও হয়নি। ${PAID_BACK_BN} একটু পরে আবার চেষ্টা করুন।`;

/** Another refund of the same payment held the lock for too long; nothing was sent. */
export class RefundBusy extends MedusaError {
  constructor(message?: string) {
    super(
      // Not CONFLICT: Medusa replaces the text of a conflict with its own.
      MedusaError.Types.NOT_ALLOWED,
      message ??
        `Another refund of this payment is still being sent. Nothing was sent or recorded for yours. ${PAID_BACK_EN} it may be the same refund: wait a minute, reload the order and check what is already refunded. Try again only if a refund is still missing. / ` +
          `এই পেমেন্টের আরেকটি রিফান্ড এখনো পাঠানো হচ্ছে। আপনার রিফান্ডের জন্য কিছু পাঠানো বা রেকর্ড করা হয়নি। ${PAID_BACK_BN} দুটি একই রিফান্ড হতে পারে: এক মিনিট অপেক্ষা করে অর্ডারটি রিলোড করুন, আর দেখুন কত টাকা আগেই রিফান্ড হয়েছে। এরপরও রিফান্ড বাকি থাকলে তবেই আবার চেষ্টা করুন।`,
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

/**
 * True when staff did ask for a refund of this payment, but with no amount or one that is not
 * whole paisa (100.005): the gateway would be asked for another amount than they typed.
 */
export function approvedWithoutExactAmount(paymentId: string | undefined): boolean {
  const approval = approvals.getStore();
  if (!approval || approval.used || approval.payment_id !== paymentId) return false;
  const taka = Number(approval.amount ?? NaN);
  return !(taka > 0) || Math.abs(taka * 100 - Math.round(taka * 100)) > 1e-6;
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

/** How long a refund waits for its turn and then for another refund of the same payment, in all. */
const LOCK_WAIT_MS = 20_000;
export const lockTimeout = (until: number) =>
  `set local lock_timeout = '${Math.max(until - Date.now(), 1)}ms'`;

// What keeps a database connection (the pool has 10) while it uses others has a line of its own, so
// none waits for another kind: 3 refund requests, 1 change of keys, 3 settlements (`withPayment`),
// 1 payment saved for an order (finish-paid-order.ts) and 1 theme (its own lock): 9 at most.
const requests = atMost(3);
/**
 * Before that, the refunds and settlements of one payment wait for each other: together they take
 * one place.
 */
export const turnOfPayment = onePerKey();
const keyChanges = atMost(1);

/** The transaction of the refund request that is running (`oneRefundAtATime`). */
const requestTrx = new AsyncLocalStorage<Knex>();

/**
 * Runs `fn` while holding this payment's refund lock (a Postgres advisory lock, on the refund
 * request's own connection and until that request ends, gateway call included). A second refund of
 * the same payment waits; if the first takes too long the second is refused, nothing sent. The
 * gateway's keys stay as they are meanwhile (`whileNoRefundIsOpen`).
 */
export async function withRefundLock<T>(
  slug: GatewaySlug,
  reference: string,
  fn: () => Promise<T>,
): Promise<T> {
  const until = Date.now() + LOCK_WAIT_MS;
  return (requestTrx.getStore() ?? pg()).transaction(async (trx) => {
    let waitsFor: string | undefined = KEYS_FIRST;
    try {
      await trx.raw(lockTimeout(until));
      await trx.raw(
        `select pg_advisory_xact_lock_shared(hashtext('technova.gateway_keys'), hashtext(?))`,
        [slug],
      );
      waitsFor = undefined; // another refund of this payment
      await trx.raw(
        `select pg_advisory_xact_lock(hashtext('technova.gateway_refund'), hashtext(?))`,
        [reference],
      );
    } catch {
      throw new RefundBusy(waitsFor);
    }
    return fn();
  });
}

/** Shown to the owner in admin, in both languages. */
export const refundOutcomeUnknown = (amount: string, order: number | null) =>
  `It is not known whether a refund of ${amount} BDT${order ? ` on order #${order}` : ""} was sent, so nothing was saved. ` +
  `Check the merchant panel and answer on the order queue page first. / ` +
  `${order ? `অর্ডার #${order}-এর ` : ""}${amount} টাকার একটি রিফান্ড পাঠানো হয়েছে কি না জানা যায়নি, তাই কিছু সেভ হয়নি। ` +
  `আগে মার্চেন্ট প্যানেল দেখে অর্ডার কিউ পেজে উত্তর দিন।`;

/**
 * Runs a change that takes a gateway's keys away or swaps them (sandbox and live), and only while
 * no refund through it is being sent or has an unknown outcome: its keys are what the shop asks
 * the gateway with. A refund that starts meanwhile waits for the change, and the change waits
 * for one that runs. Call it under the connector's lock.
 */
export async function whileNoRefundIsOpen<T>(slug: string, change: () => Promise<T>): Promise<T> {
  const gateway = GATEWAYS.find((g) => g.slug === slug);
  if (!gateway) return change();
  const until = Date.now() + LOCK_WAIT_MS;
  const locked = () =>
    pg().transaction(async (trx) => {
      try {
        await trx.raw(lockTimeout(until));
        await trx.raw(
          `select pg_advisory_xact_lock(hashtext('technova.gateway_keys'), hashtext(?))`,
          [slug],
        );
      } catch {
        throw new ConnectorBusyError();
      }
      // Nothing is being sent now, so one that still says so was cut off: it counts at any age.
      const open = (await openRefundsOf(undefined, { anyAge: true })).find(
        (r) => r.provider_id === gateway.provider_id && r.gateway.state !== "sent",
      );
      if (open) {
        throw new MedusaError(
          MedusaError.Types.NOT_ALLOWED,
          refundOutcomeUnknown(open.amount, open.display_id),
        );
      }
      return change();
    });
  return keyChanges(until, () => new ConnectorBusyError(), locked);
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

/**
 * Writes what the gateway said onto the attempt's row (also when the row is soft-deleted), in the
 * caller's transaction when it gives one.
 */
export async function markRefund(
  id: string,
  gateway: GatewayRefund,
  db: { raw: (sql: string, bindings: unknown[]) => Promise<unknown> } = pg(),
) {
  await db.raw(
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
/** Longer than any refund runs: a refund still `pending` after this was cut off by a stop. */
const RUNNING_MS = 10 * 60_000;

type LiveRefund = {
  id: string;
  provider_id: string;
  amount: string;
  status: string;
  age_ms: number;
  meanwhile: boolean;
  gateway: GatewayRefund | null;
  /** It is on the order's books, or the payment has no order. */
  on_order: boolean;
};

/** The payment's refunds that count in Medusa's books, `pending` ones included. */
async function liveRefunds(paymentId: string, arrived: Date): Promise<LiveRefund[]> {
  const { rows } = await pg().raw(
    `select r.id, p.provider_id, r.status,
            round(r.amount, 2)::text as amount, r.updated_at > ? as meanwhile,
            extract(epoch from (now() - r.updated_at))::float * 1000 as age_ms,
            r.metadata -> 'gateway' as gateway,
            (opc.order_id is null or exists (
               select 1 from order_transaction ot
                where ot.order_id = opc.order_id and ot.reference = 'refund'
                  and (ot.reference_id = r.id
                       -- older cancels wrote their refund under the payment's id
                       or ot.reference_id = r.payment_id and ot.created_at >= r.created_at)
                  and ot.deleted_at is null)) as on_order
       from refund r
       join payment p on p.id = r.payment_id
       left join order_payment_collection opc
              on opc.payment_collection_id = p.payment_collection_id and opc.deleted_at is null
      where r.payment_id = ? and r.deleted_at is null
      order by r.created_at, r.id`,
    [arrived, paymentId],
  );
  return rows as LiveRefund[];
}

/**
 * Takes a refund that never reached its end off Medusa's books, as Medusa does with one that
 * failed, and keeps the gateway's note: `sent` stays, and `sending` becomes `unknown`. Either
 * way nothing else is refunded until staff close it on the order queue page.
 */
export async function dropUnfinished(r: { id: string; gateway: GatewayRefund | null }) {
  if (r.gateway?.state === "sending") {
    await markRefund(r.id, {
      ...r.gateway,
      state: "unknown",
      detail: "the server stopped before the answer was saved",
    });
  }
  await pg().raw(
    `update refund set status = 'failed', deleted_at = now(), updated_at = now() where id = ?`,
    [r.id],
  );
}

export type OpenRefund = {
  id: string;
  payment_id: string;
  provider_id: string;
  data: Record<string, unknown> | null;
  /** "150.00" */
  amount: string;
  asked_at: Date;
  /** Still on Medusa's books: the server stopped while it was sent. */
  live: boolean;
  gateway: GatewayRefund;
  order_id: string | null;
  display_id: number | null;
};

/**
 * Refunds a gateway was asked to send that staff must close, oldest first: nobody knows the
 * outcome, or the gateway sent it (`sent`) and the shop could not save it. Of one payment, or of all. The full list leaves out one that may still be running; whoever asks about
 * one payment holds its lock, so nothing of it is running. `anyAge`: list those too. `customerId`: only
 * the payments of this customer's orders, and of their carts without an order; `on`: in a transaction.
 */
export async function openRefundsOf(
  paymentId?: string,
  {
    anyAge = false,
    customerId,
    on = pg(),
  }: { anyAge?: boolean; customerId?: string; on?: Pick<Knex, "raw"> } = {},
): Promise<OpenRefund[]> {
  const { rows } = await on.raw(
    `select r.id, r.payment_id, p.provider_id, p.data, round(r.amount, 2)::text as amount,
            r.created_at as asked_at, r.deleted_at is null as live,
            r.metadata -> 'gateway' as gateway, o.id as order_id, o.display_id
       from refund r
       join payment p on p.id = r.payment_id
       left join order_payment_collection opc
              on opc.payment_collection_id = p.payment_collection_id and opc.deleted_at is null
       left join "order" o on o.id = opc.order_id
      where (r.metadata -> 'gateway' ->> 'state' in ('sending', 'unknown')
             or r.metadata -> 'gateway' ->> 'state' = 'sent'
                and (r.deleted_at is not null
                     or opc.order_id is not null and not exists (
                          select 1 from order_transaction ot
                           where ot.order_id = opc.order_id and ot.reference = 'refund'
                             and ot.reference_id = r.id and ot.deleted_at is null)))
        and (r.payment_id = ?
             or ?::text is null and (?::boolean or r.deleted_at is not null
               or r.updated_at < now() - ?::int * interval '1 millisecond'))
        and (?::text is null or ? = case when o.id is null then (
               select cart.customer_id from cart_payment_collection cpc join cart on cart.id = cpc.cart_id
                where cpc.payment_collection_id = p.payment_collection_id and cpc.deleted_at is null
                limit 1) else o.customer_id end)
      order by r.created_at, r.id`,
    [
      paymentId ?? null,
      paymentId ?? null,
      anyAge,
      RUNNING_MS,
      customerId ?? null,
      customerId ?? null,
    ],
  );
  return (rows as OpenRefund[]).filter((r) => isGatewayProvider(r.provider_id));
}

/** Why a payment with such refunds gets no other one, or null when it has none. */
export const openRefundReason = (open: OpenRefund[]) =>
  open.length ? (open.some((r) => r.gateway.state === "sent") ? "already_sent" : "unclear") : null;

/** Why a refund request goes no further. */
type Refusal = { code: string; message: string };

const REFUND_REPEATED =
  "Another refund of this payment was just made, so this one was not sent or recorded. Reload the order and check. If you really mean a second refund, wait a minute and try again. / " +
  "এই পেমেন্টের একটি রিফান্ড এইমাত্র করা হয়েছে, তাই এটি পাঠানো বা রেকর্ড করা হয়নি। অর্ডারটি রিলোড করে দেখুন। সত্যিই আরেকটি রিফান্ড দিতে চাইলে এক মিনিট পরে আবার চেষ্টা করুন।";
const REFUND_ANSWERED =
  "Nothing was sent or recorded now: somebody has just recorded whether an earlier refund of this payment was sent. Reload the order and check what is already refunded before you refund again. / " +
  "এখন কিছু পাঠানো বা রেকর্ড করা হয়নি: এই পেমেন্টের আগের একটি রিফান্ড পাঠানো হয়েছে কি না, তা এইমাত্র কেউ রেকর্ড করেছেন। আবার রিফান্ড করার আগে অর্ডারটি রিলোড করে দেখুন কত টাকা আগেই রিফান্ড হয়েছে।";
const REFUND_RUNNING =
  "Nothing was refunded now. An earlier refund has not finished. Wait 10 minutes, then check Settings → Activity log before you try again. / " +
  "এখন কোনো রিফান্ড হয়নি। আগের একটি রিফান্ড এখনো শেষ হয়নি। 10 মিনিট অপেক্ষা করুন। আবার চেষ্টা করার আগে Settings → Activity log দেখুন।";

/** An earlier refund was missing on the order; this request put it there and did nothing else. */
export const refundFinished = (amounts: string[]): Refusal => {
  const sum = amounts.reduce((total, a) => total + Number(a), 0).toFixed(2);
  return {
    code: "refund_finished",
    message:
      `No new refund was made. An earlier refund of ${sum} BDT was missing on the order and has been added now. Make sure the customer really got this money, and only once. Reload the order and check. If you really mean another refund, wait a minute and try again. / ` +
      `নতুন কোনো রিফান্ড করা হয়নি। আগের ${sum} টাকার রিফান্ড অর্ডারে দেখা যাচ্ছিল না, এখন যোগ করা হয়েছে। গ্রাহক এই টাকা সত্যিই পেয়েছেন, এবং একবারই পেয়েছেন, তা নিশ্চিত করুন। অর্ডারটি রিলোড করে দেখুন। সত্যিই আরেকটি রিফান্ড দিতে চাইলে এক মিনিট পরে আবার চেষ্টা করুন।`,
  };
};

/**
 * Looks at the refunds already on the books of this payment, whatever its method, with its lock
 * held, before another one starts. Refused:
 *
 * - it repeats one made while it waited (a double click, or two staff members who both saw the
 *   money as not refunded), or one of the same amount in the last minute;
 * - a colleague answered for an unclear refund while it waited: it was asked for before that;
 * - one of any amount is `pending` and may still be running.
 *
 * One for the gateway's API that was cut off (still `pending` long after, or sent and not on the
 * order) is taken off the books. The provider sees its note and sends nothing before that is
 * settled.
 * One of cash, or that staff send by hand, is finished instead: saved but not on the order, or
 * `pending` long after. The route does that, under the order's lock, and makes no other. Refunds
 * that failed are not live rows, so trying those again is never a repeat.
 */
async function refundInTheWay(
  paymentId: string,
  amount: unknown,
  arrived: Date,
): Promise<Refusal | null> {
  const { rows: answered } = await pg().raw(
    `select 1 from refund
      where payment_id = ? and metadata -> 'gateway' ->> 'answered_at' > ? limit 1`,
    [paymentId, arrived.toISOString()],
  );
  if (answered.length) return { code: "refund_answered", message: REFUND_ANSWERED };
  const cutOff: LiveRefund[] = [];
  for (const r of await liveRefunds(paymentId, arrived)) {
    if (r.status === "failed") {
      cutOff.push(r); // Medusa removes such a row; a stop came first
      continue;
    }
    const unrecorded = r.gateway?.state === "sent" && !r.on_order;
    if (!r.on_order && !unrecorded && r.status === "succeeded") continue; // the route finishes it
    if (r.meanwhile || (r.age_ms < REPEAT_MS && (unrecorded || sameAmount(amount, r.amount)))) {
      return { code: "refund_repeated", message: REFUND_REPEATED };
    }
    if (r.status === "pending" && r.age_ms < RUNNING_MS) {
      return { code: "refund_running", message: REFUND_RUNNING };
    }
    // Without a note on it, a refund the gateway's API should send was never asked for.
    const pendingAtGateway =
      r.status === "pending" && (r.gateway || (await refundsByApi(r.provider_id)));
    if (unrecorded || pendingAtGateway) cutOff.push(r);
  }
  for (const r of cutOff) await dropUnfinished(r);
  return null;
}

/** Resolves when the handler has answered, also when nobody is listening any more. */
const answered = (res: MedusaResponse) =>
  new Promise<void>((resolve) => {
    const end = res.end.bind(res) as (...args: unknown[]) => MedusaResponse;
    res.end = ((...args: unknown[]) => {
      const out = end(...args);
      resolve();
      return out;
    }) as typeof res.end;
  });

/**
 * Middleware for `POST /admin/payments/:id/refund`: one refund request of a payment at a time,
 * from the first check to the last write. Medusa's refund flow also changes the order after the
 * provider has sent the money; two requests at the same moment made the second fail there, with
 * its refund already sent. The lock is held until the handler has answered: a browser that hangs
 * up earlier does not end the refund. What an earlier refund left behind is looked at first
 * (`refundInTheWay`). Three payments at once; a request that waits its turn for 20 seconds, for
 * its payment and for a place together, is refused, and has done nothing yet.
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
  let handedOn = false;
  const until = arrived.getTime() + LOCK_WAIT_MS;
  const run = () =>
    pg().transaction(async (trx) => {
      await trx.raw(lockTimeout(until));
      await trx.raw(
        `select pg_advisory_xact_lock(hashtext('technova.refund_request'), hashtext(?))`,
        [paymentId],
      );
      locked = true;
      const { amount } = (req.body ?? {}) as { amount?: unknown };
      const refusal = await refundInTheWay(paymentId, amount, arrived);
      if (refusal) {
        res.status(409).json({ type: "not_allowed", ...refusal });
        return;
      }
      const done = answered(res);
      handedOn = true;
      requestTrx.run(trx, () => next());
      await done;
    });
  const inTurn = () => requests(until, () => new RefundBusy(OTHERS_FIRST), run);
  turnOfPayment(paymentId, until, () => new RefundBusy(), inTurn).catch((err) => {
    if (handedOn || res.headersSent) return; // the handler answers, or has
    next(locked || err instanceof RefundBusy ? err : new RefundBusy());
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
  "This order is paid and the money is not refunded yet. First refund the payment on the order (if the customer paid in cash: give it back and record the refund), then cancel the order. / " +
  "এই অর্ডারের টাকা নেওয়া হয়েছে এবং এখনো রিফান্ড করা হয়নি। আগে অর্ডারের পেমেন্টটি রিফান্ড করুন (গ্রাহক ক্যাশে টাকা দিয়ে থাকলে: টাকা ফেরত দিয়ে রিফান্ডটি রেকর্ড করুন), তারপর অর্ডার বাতিল করুন।";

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
      "This order is cancelled, so nothing was sent or recorded. Send the refund from the gateway's merchant panel, then record it on the order queue page. / " +
      "এই অর্ডার বাতিল করা হয়েছে, তাই কিছু পাঠানো বা রেকর্ড করা হয়নি। গেটওয়ের মার্চেন্ট প্যানেল থেকে রিফান্ড পাঠান, তারপর অর্ডার কিউ পেজে রেকর্ড করুন।",
  });
}
