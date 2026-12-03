import { GatewayError, gatewayJson, sameAmount } from "./gateways";

/**
 * SSLCOMMERZ hosted checkout, API v4 (https://developer.sslcommerz.com/doc/v4/). Two calls:
 * open a session, and ask for a transaction by our own `tran_id`. The second is the only thing
 * that decides "paid": the browser's return and the IPN are just reasons to ask.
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

export type SslVerdict =
  { state: "paid"; data: Record<string, unknown> } | { state: "mismatch" | "failed" | "pending" };

/**
 * Reads the answer of "transaction query by tran_id". Paid = a VALID/VALIDATED row for our
 * `tran_id` whose amount and currency are exactly what we asked for. Card or account numbers
 * in the answer are never kept.
 */
export function verdict(res: Record<string, unknown>, tranId: string, amount: string): SslVerdict {
  if (res.APIConnect !== "DONE") {
    // FAILED = wrong store password, INACTIVE = store switched off: we cannot know yet.
    throw new GatewayError(`SSLCOMMERZ refused the status check (${String(res.APIConnect)})`);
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
  // A shopper may try several cards in one session: failed only when every attempt failed.
  if (rows.length && rows.every((e) => FAILED.has(String(e.status)))) return { state: "failed" };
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
