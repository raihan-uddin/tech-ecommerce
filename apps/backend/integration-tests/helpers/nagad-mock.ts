import {
  constants,
  createSign,
  createVerify,
  generateKeyPairSync,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
} from "node:crypto";
import { mockGateway, type MockAnswer, type MockRequest } from "./gateway-mock";

export const NAGAD_SANDBOX = "http://sandbox.mynagad.com:10080";
export const NAGAD_LIVE = "https://api.mynagad.com";
const SANDBOX_PATH = "/remote-payment-gateway-1.0/api/dfs";
const LIVE_PATH = "/api/dfs";

// Two throwaway RSA key pairs made for this test run: "Nagad's" and "the merchant's". No real
// key is ever used in tests.
const pair = () =>
  generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
const nagad = pair();
const merchant = pair();
const stranger = pair();
const pem = (kind: "PUBLIC" | "PRIVATE", derKey: Buffer) => ({
  key: `-----BEGIN ${kind} KEY-----\n${derKey.toString("base64")}\n-----END ${kind} KEY-----`,
  format: "pem" as const,
});

// Made for this run: no real or documented merchant id or number is in the tests.
const digits = (n: number) =>
  Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join("");
export const NAGAD_MERCHANT_ID = "9" + digits(14);
/** What the owner types into admin; the keys as Nagad's portal shows them (bare base64). */
export const NAGAD_KEYS = {
  merchant_id: NAGAD_MERCHANT_ID,
  merchant_private_key: merchant.privateKey.toString("base64"),
  nagad_public_key: nagad.publicKey.toString("base64"),
  server_ip: "203.0.113.10",
};
/** The payer's number Nagad's answers carry; our code must never keep it. */
export const PAYER_NUMBER = "017" + digits(8);

const MERCHANT_NUMBER = "018" + digits(8);

type Order = {
  orderId: string;
  challenge: string;
  amount?: string;
  callback?: string;
  /** Guide 5.2.7: Success, Aborted, Cancelled, Failed, InProgress, … */
  status: string;
};

const error = (reason: string, message: string): MockAnswer => ({
  status: 400,
  json: { reason, message },
});

/**
 * Nagad's online payment API on this machine, from "Nagad Online Payment API Integration Guide"
 * v3.3: initialize, place order ("complete") and check payment status, with the guide's RSA
 * encryption and signatures done with throwaway keys. The test plays the shopper (`status`).
 */
export async function mockNagad({ digest = "sha256" as "sha256" | "sha1" } = {}) {
  const state = {
    /** Orders by Nagad's payment reference. */
    orders: new Map<string, Order>(),
    failNext: new Map<string, "drop" | "lost">(),
    down: false,
    /** Answers are signed with somebody else's key (a forged or tampered answer). */
    forgeSignature: false,
    /** What Check Payment Status reports as the amount (a payment that is not the order's). */
    reportAmount: undefined as string | undefined,
    /** The payment page Nagad answers with, when not its own (a forged or broken answer). */
    page: undefined as string | undefined,
    /** Refuses every call with this reason (Nagad's free text instead of a code). */
    refuse: undefined as string | undefined,
    /** Odd values in otherwise right answers. */
    challenge: undefined as string | undefined,
    paymentReferenceId: undefined as string | undefined,
    issuerPaymentRefNo: undefined as unknown,
  };
  let hosts: string[] = [];

  /** Decrypts and checks a request's sensitiveData the way Nagad does. */
  const unseal = (body: Record<string, unknown>) => {
    try {
      const plain = privateDecrypt(
        { ...pem("PRIVATE", nagad.privateKey), padding: constants.RSA_PKCS1_PADDING },
        Buffer.from(String(body.sensitiveData), "base64"),
      );
      const ok = createVerify(digest)
        .update(plain)
        .verify(pem("PUBLIC", merchant.publicKey), Buffer.from(String(body.signature), "base64"));
      return ok ? (JSON.parse(plain.toString("utf8")) as Record<string, string>) : "signature";
    } catch {
      return "decrypt";
    }
  };
  /** Encrypts an answer for the merchant and signs it as Nagad. */
  const sealAnswer = (data: object): MockAnswer => {
    const plain = Buffer.from(JSON.stringify(data), "utf8");
    const signer = state.forgeSignature ? stranger : nagad;
    return {
      json: {
        sensitiveData: publicEncrypt(
          { ...pem("PUBLIC", merchant.publicKey), padding: constants.RSA_PKCS1_PADDING },
          plain,
        ).toString("base64"),
        signature: createSign("sha256")
          .update(plain)
          .sign(pem("PRIVATE", signer.privateKey))
          .toString("base64"),
      },
    };
  };

  const handler = (req: MockRequest): MockAnswer => {
    if (state.down) return "drop";
    for (const [suffix, how] of state.failNext) {
      if (req.path.includes(suffix)) {
        state.failNext.delete(suffix);
        if (how === "drop") return "drop";
        run(req);
        return "hang";
      }
    }
    return run(req);
  };

  function run(req: MockRequest): MockAnswer {
    const path = req.path.replace(SANDBOX_PATH, "").replace(LIVE_PATH, "");
    for (const header of ["x-km-ip-v4", "x-km-client-type", "x-km-api-version"]) {
      if (!req.headers[header]) return error("16_0006_064", "Mandatory Header Missing");
    }
    if (req.headers["x-km-api-version"] !== "v-0.2.0")
      return error("16_0006_999", "Invalid Request");

    if (state.refuse) return error(state.refuse, "Refused");

    const init = /^\/check-out\/initialize\/([^/]+)\/([^/]+)$/.exec(path);
    if (init && req.method === "POST") {
      const [, merchantId, orderId] = init;
      if (merchantId !== NAGAD_MERCHANT_ID)
        return error("16_0006_004", "Provided merchant ID is invalid");
      if (!/^[0-9A-Za-z]{5,20}$/.test(orderId!)) return error("16_0006_068", "Invalid Order Id");
      const body = JSON.parse(req.body) as Record<string, unknown>;
      if (!/^\d{14}$/.test(String(body.dateTime)))
        return error("16_0006_081", "Invalid Date Time Format");
      const sensitive = unseal(body);
      if (sensitive === "decrypt") return error("16_0006_057", "Decryption failed");
      if (sensitive === "signature") return error("16_0006_058", "Failed to verify signature");
      if (
        sensitive.merchantId !== merchantId ||
        sensitive.orderId !== orderId ||
        sensitive.datetime !== body.dateTime ||
        !/^[0-9A-F]{40}$/.test(sensitive.challenge ?? "")
      ) {
        return error("16_0006_059", "Invalid Sensitive Data");
      }
      if ([...state.orders.values()].some((o) => o.orderId === orderId)) {
        return error("16_0006_083", "Duplicate Order ID in same day");
      }
      const paymentReferenceId = `MOCKREF${state.orders.size}${randomBytes(12).toString("hex")}`;
      const challenge = randomBytes(20).toString("hex").toUpperCase();
      state.orders.set(paymentReferenceId, {
        orderId: orderId!,
        challenge,
        status: "OrderInitiated",
      });
      return sealAnswer({
        paymentReferenceId: state.paymentReferenceId ?? paymentReferenceId,
        challenge: state.challenge ?? challenge,
        acceptDateTime: body.dateTime,
      });
    }

    const complete = /^\/check-out\/complete\/([^/]+)$/.exec(path);
    if (complete && req.method === "POST") {
      const order = state.orders.get(complete[1]!);
      if (!order) return error("16_0006_055", "Invalid Payment Reference Id");
      const body = JSON.parse(req.body) as Record<string, unknown>;
      const sensitive = unseal(body);
      if (sensitive === "decrypt") return error("16_0006_057", "Decryption failed");
      if (sensitive === "signature") return error("16_0006_058", "Failed to verify signature");
      if (sensitive.currencyCode !== "050") return error("16_0006_080", "Invalid Currency Code");
      if (
        sensitive.merchantId !== NAGAD_MERCHANT_ID ||
        sensitive.orderId !== order.orderId ||
        sensitive.challenge !== order.challenge ||
        !/^\d+\.\d{2}$/.test(sensitive.amount ?? "") ||
        typeof body.merchantCallbackURL !== "string"
      ) {
        return error("16_0006_059", "Invalid Sensitive Data");
      }
      order.amount = sensitive.amount;
      order.callback = body.merchantCallbackURL;
      order.status = "Ready";
      return {
        json: {
          callBackUrl:
            state.page ??
            (hosts.at(-1) === NAGAD_LIVE
              ? `https://channel.mynagad.com/check-out/${complete[1]}`
              : `http://sandbox.mynagad.com:10060/check-out/${complete[1]}`),
          status: "Success",
        },
      };
    }

    const verify = /^\/verify\/payment\/([^/]+)$/.exec(path);
    if (verify && req.method === "GET") {
      const order = state.orders.get(verify[1]!);
      if (!order) return error("16_0006_055", "Invalid Payment Reference Id");
      const paid = order.status === "Success";
      return {
        json: {
          merchantId: NAGAD_MERCHANT_ID,
          orderId: order.orderId,
          paymentRefId: verify[1],
          amount: state.reportAmount ?? order.amount,
          clientMobileNo: paid ? PAYER_NUMBER : null,
          merchantMobileNo: MERCHANT_NUMBER,
          orderDateTime: null,
          issuerPaymentDateTime: paid ? "20261224100000" : null,
          issuerPaymentRefNo: paid ? (state.issuerPaymentRefNo ?? "70IZV6G7") : null,
          additionalMerchantInfo: null,
          status: order.status,
          statusCode: paid ? "00_0000_000" : null,
        },
      };
    }
    return { status: 404, json: { reason: "16_0006_999", message: "Invalid Request" } };
  }

  const server = await mockGateway([NAGAD_SANDBOX, NAGAD_LIVE], handler);
  hosts = server.hosts;
  return {
    ...server,
    state,
    /** The only order created so far (most tests have one). */
    only() {
      const [entry] = [...state.orders.entries()];
      if (!entry || state.orders.size !== 1) {
        throw new Error(`expected one order, have ${state.orders.size}`);
      }
      return { ref: entry[0], order: entry[1] };
    },
  };
}
