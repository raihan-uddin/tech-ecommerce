import {
  constants,
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import {
  type FailedReason,
  cutText,
  GatewayError,
  GatewayUnclear,
  gatewayJson,
  sameAmount,
} from "./gateways";

/**
 * Nagad online payment (merchant checkout), from "Nagad Online Payment API Integration Guide"
 * v3.3 (October 2021), API version v-0.2.0: initialize → place order ("complete") → the shopper
 * pays on Nagad's page → check payment status. Only the last call decides "paid"; the callback
 * Nagad sends the browser back with is not signed and is never read.
 *
 * Nagad gives the guide to merchants and does not publish it. Where the guide's own tables and
 * samples disagree, the reading every published merchant integration uses is taken, and each
 * such choice is marked "guide differs" below. All of it must be confirmed in Nagad's sandbox
 * (docs/runbooks/payments-go-live.md) before going live.
 */
const BASE = {
  // The guide's own sandbox address: plain HTTP, test system only.
  sandbox: "http://sandbox.mynagad.com:10080/remote-payment-gateway-1.0/api/dfs",
  // Nagad sends the live address with the live keys; this is its long-standing live host.
  live: "https://api.mynagad.com/api/dfs",
} as const;

const API_VERSION = "v-0.2.0";
/** BDT in Nagad's currency codes. */
const BDT = "050";

export type NagadConfig = {
  mode: "sandbox" | "live";
  merchant_id: string;
  /** The merchant's RSA private key (PKCS#8 or PKCS#1; PEM, or the bare base64 Nagad shows). */
  merchant_private_key: string;
  /** Nagad's RSA public key from the merchant portal (PEM or bare base64). */
  nagad_public_key: string;
  /**
   * The server's public IPv4, sent as X-KM-IP-V4 (guide differs: 5.2.2 calls that header the
   * client's IP, and Nagad's portal registers the merchant server's address separately).
   */
  server_ip: string;
  /**
   * How requests are signed. The guide says SHA1withRSA; every published integration signs
   * with SHA256withRSA (guide differs), which is the default.
   */
  signature: "sha256" | "sha1";
};

// --- Keys and crypto ---------------------------------------------------------------------

const der = (key: string) =>
  Buffer.from(key.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, ""), "base64");

/** What we encrypt for Nagad does not fit a shorter key. */
const MIN_KEY_BITS = 2048;

const rsa = (read: () => KeyObject): KeyObject | null => {
  try {
    const key = read();
    const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
    return key.asymmetricKeyType === "rsa" && bits >= MIN_KEY_BITS ? key : null;
  } catch {
    return null;
  }
};
/** The merchant's private key as pasted in admin; null when it is not an RSA key of 2048 bits or more. */
export const readPrivateKey = (pasted: string) =>
  rsa(() => createPrivateKey({ key: der(pasted), format: "der", type: "pkcs8" })) ??
  rsa(() => createPrivateKey({ key: der(pasted), format: "der", type: "pkcs1" }));
/** Nagad's public key as pasted in admin; null when it is not an RSA key of 2048 bits or more. */
export const readPublicKey = (pasted: string) =>
  rsa(() => createPublicKey({ key: der(pasted), format: "der", type: "spki" }));

function privateKey(cfg: NagadConfig): KeyObject {
  const key = readPrivateKey(cfg.merchant_private_key);
  if (!key) throw new GatewayError("the Nagad merchant private key cannot be read");
  return key;
}

function publicKey(cfg: NagadConfig): KeyObject {
  const key = readPublicKey(cfg.nagad_public_key);
  if (!key) throw new GatewayError("the Nagad public key cannot be read");
  return key;
}

/** `sensitiveData` and `signature` for a request (guide 5.1.1). */
function seal(cfg: NagadConfig, sensitive: Record<string, unknown>) {
  const plain = Buffer.from(JSON.stringify(sensitive), "utf8");
  const theirs = publicKey(cfg);
  const ours = privateKey(cfg);
  try {
    return {
      sensitiveData: publicEncrypt(
        { key: theirs, padding: constants.RSA_PKCS1_PADDING },
        plain,
      ).toString("base64"),
      signature: createSign(cfg.signature).update(plain).sign(ours).toString("base64"),
    };
  } catch {
    // An overlong challenge from Nagad, which has to go back sealed.
    throw new GatewayError("the request to Nagad cannot be sealed with its key");
  }
}

/** Nagad's error code ("16_0006_058") for the log. Its free text may name the payer: never kept. */
const code = (res: Record<string, unknown>) =>
  typeof res.reason === "string" && /^\d{1,4}(_\d{1,6}){2}$/.test(res.reason)
    ? res.reason
    : "no code";

/**
 * Opens a response's `sensitiveData` and checks that Nagad signed it (guide 5.1.1). Either
 * digest is accepted on the way in: both prove the answer came from the holder of Nagad's key.
 */
function open(cfg: NagadConfig, res: Record<string, unknown>): Record<string, unknown> {
  if (typeof res.sensitiveData !== "string" || typeof res.signature !== "string") {
    throw new GatewayError(`Nagad refused the request (${code(res)})`);
  }
  let plain: Buffer;
  try {
    plain = privateDecrypt(
      { key: privateKey(cfg), padding: constants.RSA_PKCS1_PADDING },
      Buffer.from(res.sensitiveData, "base64"),
    );
  } catch (err) {
    if (err instanceof GatewayError) throw err;
    throw new GatewayError("Nagad's answer cannot be decrypted with the merchant private key");
  }
  const signature = Buffer.from(res.signature, "base64");
  const signed = (["sha256", "sha1"] as const).some((digest) =>
    createVerify(digest).update(plain).verify(publicKey(cfg), signature),
  );
  if (!signed) throw new GatewayError("Nagad's answer is not signed with Nagad's key");
  try {
    const data: unknown = JSON.parse(plain.toString("utf8"));
    if (data && typeof data === "object") return data as Record<string, unknown>;
  } catch {
    // handled below
  }
  throw new GatewayError("Nagad's answer cannot be read");
}

/** Nagad's clock: Bangladesh time as yyyyMMddHHmmss. */
export const nagadTime = (at = new Date()) =>
  new Date(at.getTime() + 6 * 3600_000).toISOString().replace(/[-:T]/g, "").slice(0, 14);

function call(cfg: NagadConfig, path: string, body?: Record<string, unknown>) {
  return gatewayJson("Nagad", `${BASE[cfg.mode]}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "X-KM-IP-V4": cfg.server_ip,
      "X-KM-Client-Type": "PC_WEB",
      "X-KM-Api-Version": API_VERSION,
    },
    ...(body && { body: JSON.stringify(body) }),
  });
}

/** Nagad's payment page: https in live; the sandbox page is plain HTTP. */
function isNagadPage(cfg: NagadConfig, url: unknown): url is string {
  try {
    const u = new URL(String(url));
    const scheme = u.protocol === "https:" || (cfg.mode === "sandbox" && u.protocol === "http:");
    return scheme && /(^|\.)mynagad\.com$/.test(u.hostname);
  } catch {
    return false;
  }
}

// --- Payments ----------------------------------------------------------------------------

export type NagadPayment = {
  /** Ours, 5 to 20 letters and digits, unique: Nagad refuses the same one twice in a day. */
  order_id: string;
  amount: string;
  /** Nagad sends the shopper back here with ?payment_ref_id=…&status=… (which we do not read). */
  callback_url: string;
  locale: "EN" | "BN";
};

/**
 * Initialize, then place the order. Returns Nagad's reference for the payment and the page to
 * send the shopper to.
 */
export async function createPayment(cfg: NagadConfig, p: NagadPayment) {
  const merchant = encodeURIComponent(cfg.merchant_id);
  const now = nagadTime();
  const init = open(
    cfg,
    await call(cfg, `/check-out/initialize/${merchant}/${p.order_id}?locale=${p.locale}`, {
      dateTime: now,
      // "datetime" as in the guide's sample (5.1.1) and every integration; its table says
      // "dateTime" (guide differs).
      ...seal(cfg, {
        merchantId: cfg.merchant_id,
        datetime: now,
        orderId: p.order_id,
        challenge: randomBytes(20).toString("hex").toUpperCase(),
      }),
    }),
  );
  // The guide's sample calls the value to send back "random", its table "challenge".
  const challenge = init.challenge ?? init.random;
  const paymentRefId = init.paymentReferenceId;
  if (typeof paymentRefId !== "string" || !paymentRefId || typeof challenge !== "string") {
    throw new GatewayError("Nagad's answer has no payment reference");
  }
  const res = await call(cfg, `/check-out/complete/${encodeURIComponent(paymentRefId)}`, {
    ...seal(cfg, {
      merchantId: cfg.merchant_id,
      orderId: p.order_id,
      currencyCode: BDT,
      amount: p.amount,
      challenge,
    }),
    merchantCallbackURL: p.callback_url,
  });
  if (!isNagadPage(cfg, res.callBackUrl)) {
    throw new GatewayError(`Nagad refused the order (${code(res)})`);
  }
  return { payment_ref_id: paymentRefId, redirect_url: res.callBackUrl };
}

/** End states in which no money moved (guide 5.2.7). */
const FAILED = new Set([
  "Cancelled",
  "InvalidRequest",
  "Fraud",
  "Aborted",
  "UnKnownFailed",
  "Failed",
]);

/** Nobody has paid yet, and the shopper still can. */
const OPEN = new Set(["OrderInitiated", "Ready", "InProgress"]);

export type NagadVerdict =
  | { state: "paid"; data: Record<string, unknown> }
  | { state: "failed"; reason: FailedReason | undefined }
  | { state: "mismatch" | "pending" };

/**
 * Check Payment Status. Paid = "Success" for our merchant, our order id, this payment reference
 * and exactly our amount. Throws GatewayError when Nagad cannot answer, or answers with a state we
 * must not guess about, such as PartialCancelled. The payer's number in the answer is never kept.
 */
export async function checkPayment(
  cfg: NagadConfig,
  p: { payment_ref_id: string; order_id: string; amount: string },
): Promise<NagadVerdict> {
  const res = await call(cfg, `/verify/payment/${encodeURIComponent(p.payment_ref_id)}`);
  if (typeof res.status !== "string") {
    throw new GatewayUnclear(`Nagad could not report the payment (${code(res)})`);
  }
  if (res.status === "Success") {
    const ours =
      res.merchantId === cfg.merchant_id &&
      res.orderId === p.order_id &&
      res.paymentRefId === p.payment_ref_id &&
      sameAmount(res.amount, p.amount);
    if (!ours) return { state: "mismatch" };
    return {
      state: "paid",
      data: {
        ...(typeof res.issuerPaymentRefNo === "string" && {
          issuer_payment_ref: cutText(res.issuerPaymentRefNo, 200),
        }),
        paid_amount: res.amount,
      },
    };
  }
  if (FAILED.has(res.status)) {
    // The guide does not say who aborted an "Aborted" one.
    const reason =
      res.status === "Cancelled" ? "cancelled" : res.status === "Aborted" ? undefined : "failed";
    return { state: "failed", reason };
  }
  if (OPEN.has(res.status)) return { state: "pending" };
  throw new GatewayUnclear(
    `Nagad could not report the payment (status ${cutText(res.status, 20)})`,
  );
}
