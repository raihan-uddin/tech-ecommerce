import { createHash, timingSafeEqual } from "node:crypto";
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
 * SSLCOMMERZ hosted checkout, API v4.00 (https://developer.sslcommerz.com/docs). Two calls:
 * open a session, and ask for a transaction by our own `tran_id`. The second is the only thing
 * that decides "paid": the browser's return and the IPN are just reasons to ask. An IPN must
 * also carry SSLCOMMERZ's signature before it is a reason to ask.
 */
const HOST = {
  sandbox: "https://sandbox.sslcommerz.com",
  live: "https://securepay.sslcommerz.com",
} as const;

export type SslConfig = { mode: "sandbox" | "live"; store_id: string; store_password: string };

export type SslSession = {
  tran_id: string;
  amount: string;
  /** The gateway POSTs the shopper's browser here (success, fail and cancel alike). */
  return_url: string;
  ipn_url?: string | undefined;
  customer: { name: string; email: string; phone: string; address: string; city: string };
};

/** Opens a payment session; returns the gateway page to send the shopper to. */
export async function createSession(cfg: SslConfig, s: SslSession): Promise<string> {
  const form = new URLSearchParams({
    store_id: cfg.store_id,
    store_passwd: cfg.store_password,
    total_amount: s.amount,
    currency: "BDT",
    tran_id: s.tran_id,
    success_url: s.return_url,
    fail_url: s.return_url,
    cancel_url: s.return_url,
    ...(s.ipn_url && { ipn_url: s.ipn_url }),
    cus_name: s.customer.name,
    cus_email: s.customer.email,
    cus_phone: s.customer.phone,
    cus_add1: s.customer.address,
    cus_city: s.customer.city,
    cus_postcode: "0000",
    cus_country: "Bangladesh",
    // We book the courier ourselves; SSLCOMMERZ needs no shipping details.
    shipping_method: "NO",
    product_name: "Online order",
    product_category: "general",
    product_profile: "general",
  });
  const res = await gatewayJson("SSLCOMMERZ", `${HOST[cfg.mode]}/gwprocess/v4/api.php`, {
    method: "POST",
    body: form,
  });
  const url = typeof res.GatewayPageURL === "string" ? res.GatewayPageURL : "";
  if (res.status !== "SUCCESS" || !isGatewayPage(url)) {
    // `failedreason` is SSLCOMMERZ's own text (e.g. a wrong store password): no secrets in it.
    throw new GatewayError(
      `SSLCOMMERZ refused the session: ${String(res.failedreason).slice(0, 120)}`,
    );
  }
  return url;
}

function isGatewayPage(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname.endsWith(".sslcommerz.com");
  } catch {
    return false;
  }
}

const PAID = new Set(["VALID", "VALIDATED"]);
const FAILED = new Set(["FAILED", "CANCELLED", "UNATTEMPTED", "EXPIRED"]);
/** An attempt that is not finished (taken from other shops' code, not in SSLCOMMERZ's documents). */
const OPEN = new Set(["PENDING"]);

export type SslVerdict =
  | { state: "paid"; data: Record<string, unknown> }
  | { state: "failed"; reason: FailedReason | undefined }
  | { state: "mismatch" | "pending" };

/**
 * Reads the answer of "transaction query by tran_id". Paid = a VALID/VALIDATED row for our
 * `tran_id` whose amount and currency are exactly what we asked for. Card or account numbers
 * in the answer are never kept.
 */
export function verdict(res: Record<string, unknown>, tranId: string, amount: string): SslVerdict {
  if (res.APIConnect !== "DONE") {
    // FAILED = wrong store password, INACTIVE = store switched off: we cannot know yet.
    throw new GatewayKeysRefused(`SSLCOMMERZ refused the status check (${String(res.APIConnect)})`);
  }
  const rows = (Array.isArray(res.element) ? res.element : []).filter(
    (e): e is Record<string, unknown> => !!e && typeof e === "object" && e.tran_id === tranId,
  );
  const paid = rows.filter((e) => PAID.has(String(e.status)));
  if (paid.length) {
    const ok = paid.find(
      (e) =>
        e.currency_type === "BDT" &&
        e.currency === "BDT" &&
        sameAmount(e.amount, amount) &&
        sameAmount(e.currency_amount, amount),
    );
    if (!ok) return { state: "mismatch" };
    return {
      state: "paid",
      data: {
        val_id: ok.val_id,
        bank_tran_id: ok.bank_tran_id,
        // The channel ("VISA-Dutch Bangla", "BKASH-BKash"), not a card number.
        card_type: ok.card_type,
        // 1 = SSLCOMMERZ thinks the payment is risky: staff should check before shipping.
        risk_level: ok.risk_level,
        paid_amount: ok.amount,
      },
    };
  }
  const odd = rows.find((e) => !FAILED.has(String(e.status)) && !OPEN.has(String(e.status)));
  if (odd) {
    throw new GatewayUnclear(
      `SSLCOMMERZ could not report the payment (status ${String(odd.status).slice(0, 20)})`,
    );
  }
  // A shopper may try several cards in one session: failed only when every attempt failed.
  if (rows.length && rows.every((e) => FAILED.has(String(e.status)))) {
    const all = (...of: string[]) => rows.every((e) => of.includes(String(e.status)));
    return {
      state: "failed",
      reason: all("CANCELLED") ? "cancelled" : all("FAILED", "EXPIRED") ? "failed" : undefined,
    };
  }
  return { state: "pending" };
}

/** Asks SSLCOMMERZ for our transaction. Throws GatewayError when it cannot answer. */
export async function checkPayment(cfg: SslConfig, tranId: string, amount: string) {
  const query = new URLSearchParams({
    tran_id: tranId,
    store_id: cfg.store_id,
    store_passwd: cfg.store_password,
    format: "json",
  });
  const res = await gatewayJson(
    "SSLCOMMERZ",
    `${HOST[cfg.mode]}/validator/api/merchantTransIDvalidationAPI.php?${query}`,
    { method: "GET" },
  );
  return verdict(res, tranId, amount);
}

// --- IPN signature -----------------------------------------------------------------------
// The documents list `verify_sign` and `verify_key` among the IPN's fields without saying how
// they are made; the rule here is the one in SSLCOMMERZ's own library
// (github.com/sslcommerz/SSLCommerz-PHP, `SSLCOMMERZ_hash_verify`): the fields named in
// `verify_key`, plus `store_passwd` = md5 of the store password, sorted by name, joined as
// `name=value&…`, and md5 of that is `verify_sign`. The password is the only secret in it, so
// the IPN must never be able to supply `store_passwd` itself: ours is set last, and an IPN
// whose `verify_key` names it is refused.

const md5 = (value: string) => createHash("md5").update(value, "utf8").digest("hex");

/** What `verify_sign` must be for these IPN fields. Exported for the mock gateway in tests. */
export function ipnSignature(fields: Record<string, unknown>, storePassword: string): string {
  const signed: Record<string, string> = {};
  for (const name of String(fields.verify_key ?? "").split(",")) {
    if (name && fields[name] != null) signed[name] = String(fields[name]);
  }
  // After the loop, so nothing in the IPN can take the place of our store password.
  signed.store_passwd = md5(storePassword);
  return md5(
    Object.keys(signed)
      .sort()
      .map((name) => `${name}=${signed[name]}`)
      .join("&"),
  );
}

/** Only what SSLCOMMERZ signed: anyone can add fields to a genuine notification. */
export const signedFields = (fields: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    String(fields.verify_key ?? "")
      .split(",")
      .filter((name) => fields[name] != null)
      .map((name) => [name, fields[name]]),
  );

/**
 * True when the IPN was signed with our store password and names our store. The fields that
 * matter must be among the signed ones, or a signed IPN could carry unsigned extras.
 */
export function ipnIsGenuine(cfg: SslConfig, fields: Record<string, unknown>): boolean {
  const names = String(fields.verify_key ?? "").split(",");
  if (names.includes("store_passwd")) return false;
  if (!["tran_id", "status", "store_id"].every((name) => names.includes(name))) return false;
  // The signature is over "name=value&name=value": with "&name=" inside a value, or a "&" in a
  // name, the same text could be read as other fields. A "&" alone is fine: banks have it.
  if (names.some((n) => n.includes("&") || /&[^&=]*=/.test(String(fields[n] ?? "")))) {
    return false;
  }
  if (fields.store_id !== cfg.store_id || typeof fields.verify_sign !== "string") return false;
  const theirs = Buffer.from(fields.verify_sign.toLowerCase(), "utf8");
  const ours = Buffer.from(ipnSignature(fields, cfg.store_password), "utf8");
  return theirs.length === ours.length && timingSafeEqual(theirs, ours);
}

// --- Refunds -----------------------------------------------------------------------------
// "Initiate the refund" and "Query refund status" (same address as the transaction query).
// SSLCOMMERZ sends the money later; in live it accepts refund calls only from a registered
// public IP.

const VALIDATOR = "/validator/api/merchantTransIDvalidationAPI.php";

async function validator(cfg: SslConfig, params: Record<string, string>) {
  const query = new URLSearchParams({
    ...params,
    store_id: cfg.store_id,
    store_passwd: cfg.store_password,
    format: "json",
  });
  const res = await gatewayJson("SSLCOMMERZ", `${HOST[cfg.mode]}${VALIDATOR}?${query}`, {
    method: "GET",
  });
  if (["FAILED", "INVALID_REQUEST", "INACTIVE"].includes(String(res.APIConnect))) {
    throw new GatewayError(`SSLCOMMERZ refused the request (${String(res.APIConnect)})`);
  }
  // Neither refused nor done (a gateway's error page as JSON, say): it may have been carried out.
  if (res.APIConnect !== "DONE") throw new GatewayNoAnswer("SSLCOMMERZ gave no usable answer");
  return res;
}

export type SslRefund = {
  /** The bank's id of the paid transaction, kept when it was verified. */
  bank_tran_id: string;
  /** Our transaction id of the payment (the session reference). */
  tran_id: string;
  /** Ours, unique per refund. */
  refund_trans_id: string;
  amount: string;
  remarks: string;
  /** SSLCOMMERZ's references of the refunds we already hold for this payment. */
  known: string[];
};

/**
 * Asks SSLCOMMERZ to refund; returns its reference for the request once SSLCOMMERZ has shown
 * it belongs to this payment. SSLCOMMERZ cannot be asked about a refund by our own id, so one
 * whose outcome is unknown is never sent again: staff look in the merchant panel and record it.
 *
 * - "success": the request was taken.
 * - "processing" ("the refund has been initiated already") is about another request: unknown.
 * - Either way the answer must name our bank transaction and our transaction id, must not be
 *   about a refund we already hold, and "Query refund status" for the returned reference must
 *   agree and not say cancelled. The documents list no amount in either answer; one that is
 *   there must be ours.
 * - "failed" is the only "not sent" (`GatewayError`).
 * - Anything else: `GatewayNoAnswer`, the outcome is unknown.
 */
export async function initiateRefund(cfg: SslConfig, r: SslRefund) {
  const res = await validator(cfg, {
    bank_tran_id: r.bank_tran_id,
    refund_trans_id: r.refund_trans_id,
    refund_amount: r.amount,
    refund_remarks: r.remarks.slice(0, 255),
    refe_id: r.tran_id.slice(0, 50),
  });
  if (res.status === "failed") {
    // `errorReason` is SSLCOMMERZ's own text: no secrets in it.
    throw new GatewayError(
      `SSLCOMMERZ refused the refund: ${String(res.errorReason || res.status).slice(0, 120)}`,
    );
  }
  const id = res.refund_ref_id;
  if (res.status !== "success" || typeof id !== "string" || !id) {
    throw new GatewayNoAnswer("SSLCOMMERZ's answer does not say whether it took this refund");
  }
  let state: Awaited<ReturnType<typeof refundState>>;
  try {
    state = await refundState(cfg, id);
  } catch (err) {
    if (!(err instanceof GatewayError)) throw err;
    throw new GatewayNoAnswer(
      `SSLCOMMERZ took the refund but could not confirm it (${err.message})`,
    );
  }
  const ours = (x: Record<string, unknown>, tran: unknown) =>
    x.bank_tran_id === r.bank_tran_id &&
    tran === r.tran_id &&
    (x.refund_amount == null || sameAmount(x.refund_amount, r.amount));
  if (
    r.known.includes(id) ||
    !ours(res, res.trans_id) ||
    !ours(state, state.tran_id) ||
    state.status === "cancelled"
  ) {
    // Accepted, but not provably this payment's refund: staff must look before anything else.
    throw new GatewayNoAnswer("SSLCOMMERZ's answer does not match this payment's refund");
  }
  return { refund_ref_id: id };
}

/** Where a refund is: "refunded", "processing" or "cancelled" (SSLCOMMERZ's words). */
export async function refundState(cfg: SslConfig, refundRefId: string) {
  const res = await validator(cfg, { refund_ref_id: refundRefId });
  if (res.refund_ref_id !== refundRefId || typeof res.status !== "string") {
    throw new GatewayError("SSLCOMMERZ does not know this refund");
  }
  return {
    status: res.status,
    refunded_on: res.refunded_on ?? null,
    bank_tran_id: res.bank_tran_id,
    tran_id: res.tran_id,
    refund_amount: res.refund_amount,
  };
}
