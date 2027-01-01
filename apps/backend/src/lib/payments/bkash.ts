import type { GatewayConfig } from "./gateway-config";
import { createHash } from "node:crypto";
import Redis from "ioredis";
import { decryptJson, encryptJson } from "../secrets/encryption";
import {
  type FailedReason,
  GatewayError,
  GatewayKeysRefused,
  GatewayNoAnswer,
  GatewayUnclear,
  gatewayJson,
  sameAmount,
} from "./gateways";

/**
 * bKash tokenised checkout without agreement, API v2 (https://developer.bka.sh/docs):
 * grant token → create payment → the shopper approves on bKash's page → execute → query.
 * Execute takes the money; Query Payment decides "paid". The callback's `status` is never used.
 */
const BASE = {
  sandbox: "https://tokenized.sandbox.bka.sh/v2/tokenized-checkout",
  // bKash sends the live address with the live keys; this is its long-standing live host.
  live: "https://tokenized.pay.bka.sh/v2/tokenized-checkout",
} as const;

export type BkashConfig = {
  mode: "sandbox" | "live";
  username: string;
  password: string;
  app_key: string;
  app_secret: string;
};

/** The saved keys, as this file's calls take them. */
export const bkashConfig = (cfg: GatewayConfig): BkashConfig => ({
  mode: cfg.mode,
  username: cfg.values.username!,
  password: cfg.values.password!,
  app_key: cfg.values.app_key!,
  app_secret: cfg.values.app_secret!,
});

/** bKash's code for a log line: anything that is not a short code is not written. */
const codeText = (code: unknown) => (/^\w{1,10}$/.test(String(code)) ? String(code) : "unreadable");

// --- Grant token -------------------------------------------------------------------------
// bKash blocks an app for an hour when it asks for more than two tokens in an hour, so the token
// is shared by every server process (Redis, encrypted) and survives a restart. Without REDIS_URL
// (tests, local) it lives in memory.

type Token = { id_token: string; expires_at: number };
const TOKEN_AAD = "bkash.token";
/** A Redis that takes the connection but does not answer must not hold up a payment (issue 1797). */
const REDIS_TIMEOUT_MS = 2000;
/** Stop using a token this long before bKash expires it. */
const EXPIRY_MARGIN_SEC = 300;

/** After a login without a readable answer, this long passes before the next one. */
const NO_ANSWER_MS = 60_000;
/** In Redis in the token's place while that lasts, with the time it ends. */
const NO_ANSWER = "no-answer:";

const memory = new Map<string, Token>();
const unanswered = new Map<string, number>();
const granting = new Map<string, Promise<string>>();
let redis: Redis | null | undefined;

function redisClient(): Redis | null {
  if (redis === undefined) {
    redis = process.env.REDIS_URL
      ? new Redis(process.env.REDIS_URL, {
          maxRetriesPerRequest: 2,
          commandTimeout: REDIS_TIMEOUT_MS,
        })
      : null;
  }
  return redis;
}

const tokenKey = (cfg: BkashConfig) =>
  "bkash:token:" +
  createHash("sha256")
    .update(`${cfg.mode}|${cfg.username}|${cfg.app_key}`)
    .digest("hex")
    .slice(0, 32);

async function cachedToken(key: string): Promise<Token | null> {
  const valid = (token?: Token) => (token && token.expires_at > Date.now() ? token : null);
  const own = valid(memory.get(key));
  if (own) return own;
  try {
    const stored = await redisClient()?.get(key);
    if (stored?.startsWith(NO_ANSWER)) {
      unanswered.set(key, Number(stored.slice(NO_ANSWER.length)));
      return null;
    }
    const shared = valid(stored ? decryptJson<Token>(stored, { aad: TOKEN_AAD }) : undefined);
    // Kept here too: the next payment needs no Redis, and no new token while Redis is away.
    if (shared) memory.set(key, shared);
    return shared;
  } catch {
    // Redis down or an old envelope: ask bKash for a new token.
    return null;
  }
}

async function noteNoAnswer(key: string) {
  const until = Date.now() + NO_ANSWER_MS;
  unanswered.set(key, until);
  try {
    // NX: never over a token that another process has got meanwhile.
    await redisClient()?.set(key, `${NO_ANSWER}${until}`, "PX", NO_ANSWER_MS, "NX");
  } catch {
    // Redis down: this process still knows.
  }
}

async function grantToken(cfg: BkashConfig, key: string): Promise<string> {
  const res = await gatewayJson("bKash", `${BASE[cfg.mode]}/auth/grant-token`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      username: cfg.username,
      password: cfg.password,
    },
    body: JSON.stringify({ app_key: cfg.app_key, app_secret: cfg.app_secret }),
  }).catch(async (err: unknown) => {
    if (err instanceof GatewayNoAnswer) await noteNoAnswer(key);
    throw err;
  });
  if (res.statusCode !== "0000" || typeof res.id_token !== "string") {
    // bKash answered and said no: asking again at once only burns the two grants an hour.
    refused.set(refusalKey(cfg), Date.now() + REFUSAL_SEC * 1000);
    throw new GatewayKeysRefused(`bKash refused the keys (code ${codeText(res.statusCode)})`);
  }
  const ttl = Math.max(60, (Number(res.expires_in) || 3600) - EXPIRY_MARGIN_SEC);
  const token = { id_token: res.id_token, expires_at: Date.now() + ttl * 1000 };
  memory.set(key, token);
  try {
    await redisClient()?.set(key, encryptJson(token, { aad: TOKEN_AAD }), "EX", ttl);
  } catch {
    // Redis down: this process still has the token in memory.
  }
  return token.id_token;
}

// A refused grant is remembered for ten minutes (per process), for exactly these keys: saving
// corrected keys in admin tries again at once. For a grant without an answer see NO_ANSWER_MS.
const REFUSAL_SEC = 600;
const refused = new Map<string, number>();
const refusalKey = (cfg: BkashConfig) =>
  createHash("sha256")
    .update([cfg.mode, cfg.username, cfg.password, cfg.app_key, cfg.app_secret].join("|"))
    .digest("hex");

async function idToken(cfg: BkashConfig): Promise<string> {
  if ((refused.get(refusalKey(cfg)) ?? 0) > Date.now()) {
    throw new GatewayKeysRefused(
      "bKash refused these keys a few minutes ago; not asking again yet",
    );
  }
  const key = tokenKey(cfg);
  const cached = await cachedToken(key);
  if (cached) return cached.id_token;
  if ((unanswered.get(key) ?? 0) > Date.now()) {
    throw new GatewayNoAnswer("bKash did not answer the login a moment ago; not asking again yet");
  }
  // One grant at a time per key, however many shoppers are waiting.
  let grant = granting.get(key);
  if (!grant) {
    grant = grantToken(cfg, key).finally(() => granting.delete(key));
    granting.set(key, grant);
  }
  return grant;
}

/** Test helper: forget every cached token. */
export function resetBkashTokens() {
  memory.clear();
  unanswered.clear();
  refused.clear();
}

// --- Payments ----------------------------------------------------------------------------

async function call(cfg: BkashConfig, path: string, body: Record<string, string>) {
  return gatewayJson("bKash", `${BASE[cfg.mode]}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      authorization: await idToken(cfg),
      "x-app-key": cfg.app_key,
    },
    body: JSON.stringify(body),
  });
}

function isBkashPage(url: unknown): url is string {
  try {
    const u = new URL(String(url));
    return u.protocol === "https:" && /\.(bkash\.com|bka\.sh)$/.test(u.hostname);
  } catch {
    return false;
  }
}

export type BkashPayment = {
  ref: string;
  amount: string;
  /** bKash sends the shopper back here with ?paymentID=…&status=… (which we do not read). */
  callback_url: string;
  /** Shown on bKash's page; a wallet number is filled in for the shopper. */
  payer: string;
};

/** Creates the payment; returns bKash's id for it and the page to send the shopper to. */
export async function createPayment(cfg: BkashConfig, p: BkashPayment) {
  const res = await call(cfg, "/payment/create", {
    payerReference: p.payer,
    callbackURL: p.callback_url,
    amount: p.amount,
    currency: "BDT",
    intent: "sale",
    merchantInvoiceNumber: p.ref,
  });
  const url = res.bkashURL ?? res.bKashURL;
  if (typeof res.paymentId !== "string" || !isBkashPage(url)) {
    throw new GatewayError(`bKash refused the payment (code ${codeText(res.externalCode)})`);
  }
  return { payment_id: res.paymentId, redirect_url: url };
}

/** The bKash account and mode a payment belongs to, without showing the key. */
const account = (cfg: BkashConfig) =>
  createHash("sha256").update(`${cfg.mode}:${cfg.app_key}`).digest("hex").slice(0, 16);

/** Kept with a payment as it is created, for `pastLife`. */
export const madeWith = (cfg: BkashConfig) => ({
  created_at: new Date().toISOString(),
  account: account(cfg),
});

/** "Valid for 24 hours from creation": https://developer.bka.sh/docs/execute-payment-4 */
const PAYMENT_ID_MS = 24 * 60 * 60 * 1000;

/**
 * Whether nobody can pay with this payment's id any more: bKash documents that an id lives 24
 * hours. Known only for a payment of this same account and mode, whose creation time we kept.
 */
export function pastLife(cfg: BkashConfig, data: Record<string, unknown>, now = Date.now()) {
  return data.account === account(cfg) && now - Date.parse(String(data.created_at)) > PAYMENT_ID_MS;
}

/**
 * Execute's answers that say it was done before, so the money may have been taken: "The payment has
 * already been completed", "Transaction has already been completed", "The payment execution has
 * already been completed", "The authorized payment has already been processed"
 * (https://developer.bka.sh/docs/payment-error-codes).
 */
const DONE_BEFORE = new Set(["2062", "2068", "2117", "2119"]);

/**
 * Execute's answers that do not say that nothing was taken: "Process failed", "Exception occurred"
 * (two codes), "Duplicate for all transactions". Not 2056 "Invalid Payment State": that is what
 * execute says of a payment the shopper did not approve (sandbox, 30 Dec 2026).
 */
const UNCLEAR = new Set(["2003", "2020", "2024", "2029"]);
/**
 * Whether execute's code is certain to mean that nothing was taken. A code outside 2xxx is about
 * bKash's system, not about this payment: after 9999 "System Error." the sandbox answered a later
 * execute with 2117, so the first one had been registered (30 Dec 2026).
 */
const clearRefusal = (code: string) =>
  /^2\d{3}$/.test(code) && !DONE_BEFORE.has(code) && !UNCLEAR.has(code);

const NOT_PAID = new Set(["initiated", "expired", "declined", "cancelled", "canceled", "failed"]);

export type BkashVerdict =
  | { state: "paid"; data: Record<string, unknown> }
  | { state: "failed"; reason: FailedReason | undefined }
  | { state: "mismatch" | "pending" };

/**
 * bKash answers the same after Cancel and after a wrong PIN: 2056 "Invalid Payment State" to the
 * execute, "Initiated" to the query (sandbox, 30 Dec 2026). Only its callback address tells them
 * apart, which is never read. So most of the time this is not known.
 */
function failedReason(
  execute: Record<string, unknown> | undefined,
  query: Record<string, unknown>,
): FailedReason | undefined {
  const status = String(query.transactionStatus).toLowerCase();
  if (status === "cancelled" || status === "canceled") return "cancelled";
  if (status === "declined" || status === "failed") return "failed";
  const code = String(execute?.externalCode ?? "2056");
  return code === "2056" ? undefined : "failed";
}

/**
 * Executes the payment, then asks Query Payment what really happened (bKash's own advice when
 * execute times out, and what makes a repeat harmless: a second execute answers "already
 * completed" and the query still says Completed). Throws GatewayError when the query cannot
 * answer, so the session stays open. The payer's wallet number in the answers is never kept.
 */
export async function settlePayment(
  cfg: BkashConfig,
  paymentId: string,
  amount: string,
  /**
   * Runs before the money is taken; when it throws, nothing is sent (issue 1820). null = only ask
   * (a session being thrown away must never take the shopper's money).
   */
  beforeExecute: (() => Promise<unknown>) | null,
  /** `executed`: kept from an earlier check that ended without knowing (`keep`). */
  {
    executed = false,
    past = false,
    ref,
    refused,
  }: {
    executed?: boolean;
    past?: boolean;
    /** Our reference, sent as the invoice. */ ref?: string;
    /** Told bKash's code when it answers execute with an error (issue 2268). */
    refused?: (code: string) => void;
  } = {},
): Promise<BkashVerdict> {
  /** What execute itself said: undefined when it did not answer (it may still go through). */
  let answer: Record<string, unknown> | undefined;
  /** Kept with the payment when this check does not end: the money may have been taken. */
  let keep: { executed: true } | undefined;
  // Never a second execute after one without a clear answer: from then on bKash is only asked.
  const send = !!beforeExecute && !executed;
  if (send) {
    // Without a token nothing is sent, so there is nothing to keep or to note.
    await idToken(cfg);
    await beforeExecute();
    try {
      answer = await call(cfg, "/payment/execute", { paymentId });
      const code = String(answer.externalCode ?? "");
      if (!clearRefusal(code)) keep = { executed: true };
      if (code) refused?.(codeText(code));
    } catch (err) {
      if (!(err instanceof GatewayError)) throw err;
      if (err instanceof GatewayNoAnswer) keep = { executed: true };
    }
  }
  const q = await call(cfg, "/query/payment", { paymentId }).catch((err: unknown) => {
    if (err instanceof GatewayError) err.keep = keep;
    throw err;
  });
  if (q.paymentId === paymentId && q.transactionStatus === "Completed") {
    // An invoice that is not ours: the payment of another checkout. The sandbox calls the field
    // `merchantInvoice` (30 Dec 2026); an answer without it is taken as before.
    const invoice = q.merchantInvoice ?? q.merchantInvoiceNumber;
    if (ref && invoice && invoice !== ref) return { state: "mismatch" };
    if (q.currency !== "BDT" || !sameAmount(q.amount, amount)) return { state: "mismatch" };
    return { state: "paid", data: { trx_id: q.trxId, paid_amount: q.amount } };
  }
  // Not completed. That is final, and the shopper may start a new payment, only while no execute can
  // still go through:
  // - execute refused just now, or we only look; and
  // - no execute is open from an earlier check. bKash's answer to that one never came, so "Initiated"
  //   may become "Completed": the payment stays open, and every later check (the shopper's return,
  //   a cancel) asks again, until the id is past its life. On purpose stricter than bKash's page
  //   "Execute Payment", which lets a shop start again as soon as the query says "Initiated" 30
  //   seconds after an execute without an answer: we cannot see whether that execute is still on
  //   its way, and being wrong takes the shopper's money twice, or for a cart that has changed.
  // bKash's documents name only "Initiated" here; the other words are final states its other
  // products use, accepted in case this API reports them. An unknown status stays open.
  const unpaid =
    q.paymentId === paymentId && NOT_PAID.has(String(q.transactionStatus).toLowerCase());
  // "Invalid Payment ID" also comes for other keys or the other mode, so it counts only for an id
  // that is past its life. bKash documents that an executed one can still be queried.
  const gone = q.externalCode === "2002" && past && !executed;
  if (((unpaid && (!executed || past)) || gone) && (!send || answer) && !keep) {
    // Only asked, and the id still lives: the shopper can pay it. Past its life this answer came
    // after the end, so it is final.
    const started = String(q.transactionStatus).toLowerCase() === "initiated";
    if (!beforeExecute && started && !past) return { state: "pending" };
    return { state: "failed", reason: failedReason(answer, q) };
  }
  throw Object.assign(
    new GatewayUnclear(`bKash could not report the payment (code ${codeText(q.externalCode)})`),
    { keep },
  );
}

// --- Refunds -----------------------------------------------------------------------------
// Refund API v2 (https://developer.bka.sh/docs/refund): full or partial, up to 10 per
// transaction, within 60 days, never above bKash's `maxRefundableAmount`; the same refund is
// refused within 10 minutes. bKash checks all of that; its answer is what we report.

export type BkashRefund = {
  payment_id: string;
  trx_id: string;
  /** "150.00": the amount to send back. */
  amount: string;
  /** bKash's "product tag": our reference for the payment. */
  sku: string;
  reason: string;
  /** bKash's ids of the refunds we already hold for this payment. */
  known: string[];
  /** Amounts of the refunds staff sent from the merchant panel and recorded in the shop. */
  by_hand: string[];
};

/** bKash allows anything but < > & in free text, up to 255 characters. */
const freeText = (value: string) => value.replace(/[<>&]/g, "").slice(0, 255);

/** The completed refunds bKash holds that nothing in the shop accounts for. */
async function unknownRefunds(cfg: BkashConfig, r: BkashRefund) {
  const byHand = [...r.by_hand];
  return (await refundStatus(cfg, r.payment_id, r.trx_id)).filter((x) => {
    if (r.known.includes(x.refund_trx_id)) return false;
    const i = byHand.findIndex((amount) => sameAmount(x.amount, amount));
    if (i >= 0) byHand.splice(i, 1);
    return i < 0;
  });
}

/**
 * Sends a refund; returns bKash's id for it. Refund Status is asked before anything is sent:
 *
 * - bKash holds a refund of this amount the shop does not know: that is this one, nothing is sent.
 * - It holds one of another amount the shop does not know: refused, staff must look.
 * - It cannot say: nothing is sent.
 * - One it lists is neither completed nor failed: nothing is sent, the outcome is unknown.
 *
 * Then the refund is sent. Only an error code of bKash means "not sent" (`GatewayError`). After
 * no answer, or one that is not about this refund, Refund Status is asked again (bKash's own
 * advice); if it does not show the refund it is `GatewayNoAnswer`: bKash may still send it.
 */
export async function refundPayment(cfg: BkashConfig, r: BkashRefund) {
  let before: Awaited<ReturnType<typeof unknownRefunds>>;
  try {
    before = await unknownRefunds(cfg, r);
  } catch (err) {
    if (!(err instanceof GatewayError) || err instanceof RefundInProgress) throw err;
    throw new GatewayError(`bKash could not say which refunds it already sent (${err.message})`);
  }
  const earlier = before.find((x) => sameAmount(x.amount, r.amount));
  if (earlier) return { refund_trx_id: earlier.refund_trx_id };
  if (before[0]) {
    throw new GatewayError(
      `bKash already sent a refund of ${String(before[0].amount).slice(0, 12)} BDT that the shop has no record of`,
    );
  }

  try {
    const res = await call(cfg, "/refund/payment/transaction", {
      paymentId: r.payment_id,
      trxId: r.trx_id,
      refundAmount: r.amount,
      sku: freeText(r.sku),
      reason: freeText(r.reason),
    });
    if (
      res.refundTransactionStatus === "Completed" &&
      res.originalTrxId === r.trx_id &&
      typeof res.refundTrxId === "string" &&
      sameAmount(res.refundAmount, r.amount)
    ) {
      return { refund_trx_id: res.refundTrxId };
    }
    // bKash's documented refusals are 2xxx and 3xxx; anything else (a gateway timeout, a system
    // error, an answer about another refund) does not say that no money moved.
    if (/^[23]\d{3}$/.test(String(res.externalCode)) && !res.refundTrxId) {
      throw new GatewayError(`bKash refused the refund (code ${String(res.externalCode)})`);
    }
    throw new GatewayNoAnswer("bKash's answer does not confirm this refund");
  } catch (err) {
    if (!(err instanceof GatewayNoAnswer)) throw err;
    const sent = await unknownRefunds(cfg, r).then(
      (list) => list.find((x) => sameAmount(x.amount, r.amount)),
      () => undefined,
    );
    if (sent) return { refund_trx_id: sent.refund_trx_id };
    throw new GatewayNoAnswer(`${err.message} and it does not show the refund yet`);
  }
}

/**
 * After a request whose outcome is unknown: bKash's id for the refund, if it lists one of this
 * amount that the shop does not know. Nothing is sent. Not listed is not "not sent".
 */
export async function findRefund(cfg: BkashConfig, r: BkashRefund) {
  const sent = (await unknownRefunds(cfg, r)).find((x) => sameAmount(x.amount, r.amount));
  if (!sent) throw new GatewayNoAnswer("bKash does not show the refund");
  return { refund_trx_id: sent.refund_trx_id };
}

/** bKash lists a refund that is not finished, or that we cannot read: it may still move money. */
class RefundInProgress extends GatewayNoAnswer {}

/** A refund in one of these states moved no money and never will. */
const REFUND_FAILED = new Set(["failed", "declined", "cancelled", "canceled"]);

/**
 * The completed refunds bKash holds for one payment. Throws GatewayError if it cannot say, and
 * `RefundInProgress` while any refund it lists is neither completed nor failed.
 */
export async function refundStatus(cfg: BkashConfig, paymentId: string, trxId: string) {
  const res = await call(cfg, "/refund/payment/status", { paymentId, trxId });
  if (res.originalTrxId !== trxId || !Array.isArray(res.refundTransactions)) {
    throw new GatewayError(
      `bKash could not report the refunds (code ${codeText(res.externalCode)})`,
    );
  }
  const completed: { refund_trx_id: string; amount: string | number }[] = [];
  for (const x of res.refundTransactions as (Record<string, unknown> | null)[]) {
    const status = String(x?.refundTransactionStatus);
    if (REFUND_FAILED.has(status.toLowerCase())) continue;
    const amount = x?.refundAmount as string | number;
    if (status !== "Completed" || typeof x?.refundTrxId !== "string" || !(Number(amount) > 0)) {
      throw new RefundInProgress(
        `bKash lists a refund that is not completed (status ${status.slice(0, 20)})`,
      );
    }
    completed.push({ refund_trx_id: x.refundTrxId, amount });
  }
  return completed;
}
