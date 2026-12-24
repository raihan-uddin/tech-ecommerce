import { ipnSignature } from "../../src/lib/payments/sslcommerz";
import { mockGateway, type MockAnswer, type MockRequest } from "./gateway-mock";

export const SSL_SANDBOX = "https://sandbox.sslcommerz.com";
export const SSL_LIVE = "https://securepay.sslcommerz.com";

// Obviously fake values, built at run time; no real key is ever used in tests.
const fake = (name: string) => ["test", name, "0".repeat(8)].join("-");
export const SSL_KEYS = { store_id: fake("store"), store_password: fake("storepw") };
/** The card number SSLCOMMERZ's answers carry; our code must never keep it. */
export const CARD_NO = "432155******3964";

/** One payment attempt in a session, as "transaction query by tran_id" lists it. */
type Attempt = { status: string; amount: string; currency?: string; risk?: string };
type Refund = {
  refund_ref_id: string;
  refund_trans_id: string;
  bank_tran_id: string;
  tran_id: string;
  amount: string;
  status: string;
};

/** The fields SSLCOMMERZ signs in an IPN, from the sample in its documents. */
const VERIFY_KEY =
  "amount,bank_tran_id,base_fair,card_brand,card_issuer,card_issuer_country," +
  "card_issuer_country_code,card_no,card_type,currency,currency_amount,currency_rate," +
  "currency_type,risk_level,risk_title,status,store_amount,store_id,tran_date,tran_id,val_id," +
  "value_a,value_b,value_c,value_d";

/**
 * SSLCOMMERZ v4 on this machine, from https://developer.sslcommerz.com/docs: session create,
 * transaction query by tran_id, refund initiate and refund query. The test plays the shopper
 * (`attempts`) and breaks things (`failNext`, `down`).
 */
export async function mockSslcommerz() {
  const state = {
    /** Sessions opened, by tran_id: the amount we asked for. */
    sessions: new Map<string, { amount: string; ipn_url: string | null }>(),
    /** What the shopper did on the gateway page, by tran_id. */
    attempts: new Map<string, Attempt[]>(),
    refunds: [] as Refund[],
    /** "drop": the next call to a path ending in the key gets no answer. "lost": it is done, and the answer never arrives. Used once. */
    failNext: new Map<string, "drop" | "lost">(),
    down: false,
    /** SSLCOMMERZ refuses refunds (refund API not enabled for the store, or IP not registered). */
    refundsRefused: false,
    /** Another refund of the payment is in progress: a new request is answered "processing". */
    refundInProgress: false,
    /** Fields changed in the answer to a refund request (an answer not about our payment). */
    refundAnswer: {} as Record<string, string>,
    /** Fields changed in the answer to "Query refund status". */
    refundQueryAnswer: {} as Record<string, string>,
    /** "Query refund status" gets no answer. */
    refundQueryDown: false,
  };
  const bankTranId = (tranId: string) => `bank-${tranId}`;

  const handler = (req: MockRequest): MockAnswer => {
    if (state.down) return "drop";
    for (const [suffix, how] of state.failNext) {
      if (req.path.endsWith(suffix)) {
        state.failNext.delete(suffix);
        if (how === "drop") return "drop";
        run(req);
        return "hang";
      }
    }
    return run(req);
  };

  function run(req: MockRequest): MockAnswer {
    if (req.method === "POST" && req.path === "/gwprocess/v4/api.php") {
      const form = new URLSearchParams(req.body);
      if (
        form.get("store_id") !== SSL_KEYS.store_id ||
        form.get("store_passwd") !== SSL_KEYS.store_password
      ) {
        return {
          json: { status: "FAILED", failedreason: "Store Credential Error Or Store is De-active" },
        };
      }
      const amount = Number(form.get("total_amount"));
      for (const name of [
        "tran_id",
        "success_url",
        "fail_url",
        "cancel_url",
        "cus_name",
        "cus_email",
        "cus_phone",
        "product_name",
        "product_category",
        "product_profile",
        "shipping_method",
      ]) {
        if (!form.get(name))
          return { json: { status: "FAILED", failedreason: `${name} is missing` } };
      }
      if (form.get("currency") !== "BDT" || !(amount >= 10 && amount <= 500000)) {
        return { json: { status: "FAILED", failedreason: "Invalid amount or currency" } };
      }
      const tranId = form.get("tran_id")!;
      state.sessions.set(tranId, {
        amount: form.get("total_amount")!,
        ipn_url: form.get("ipn_url"),
      });
      return {
        json: {
          status: "SUCCESS",
          failedreason: "",
          sessionkey: "S".repeat(32),
          GatewayPageURL: `${SSL_SANDBOX}/gwprocess/v4/gw.php?Q=PAY&SESSIONKEY=${tranId}`,
        },
      };
    }

    if (req.method === "GET" && req.path === "/validator/api/merchantTransIDvalidationAPI.php") {
      const q = req.query;
      if (
        q.get("store_id") !== SSL_KEYS.store_id ||
        q.get("store_passwd") !== SSL_KEYS.store_password
      ) {
        return { json: { APIConnect: "FAILED" } };
      }
      // Query refund status
      if (q.get("refund_ref_id")) {
        if (state.refundQueryDown) return "drop";
        const refund = state.refunds.find((r) => r.refund_ref_id === q.get("refund_ref_id"));
        if (!refund)
          return { json: { APIConnect: "DONE", status: "", errorReason: "Invalid refund_ref_id" } };
        return {
          json: {
            APIConnect: "DONE",
            bank_tran_id: refund.bank_tran_id,
            tran_id: refund.tran_id,
            initiated_on: "2026-12-24 10:00:00",
            refunded_on: refund.status === "refunded" ? "2026-12-24 18:00:00" : "",
            status: refund.status,
            refund_ref_id: refund.refund_ref_id,
            ...state.refundQueryAnswer,
          },
        };
      }
      // Initiate the refund
      if (q.get("bank_tran_id")) {
        const fail = (errorReason: string): MockAnswer => ({
          json: {
            APIConnect: "DONE",
            bank_tran_id: q.get("bank_tran_id"),
            status: "failed",
            errorReason,
          },
        });
        if (state.refundsRefused) return fail("Refund is not enabled for this store");
        const tranId = [...state.attempts.keys()].find(
          (t) => bankTranId(t) === q.get("bank_tran_id"),
        );
        const paid =
          tranId && state.attempts.get(tranId)!.find((a) => a.status.startsWith("VALID"));
        if (!paid || !q.get("refund_trans_id") || !q.get("refund_remarks"))
          return fail("Invalid request");
        const again =
          state.refunds.find((r) => r.refund_trans_id === q.get("refund_trans_id")) ??
          (state.refundInProgress ? state.refunds[0] : undefined);
        if (again) {
          return {
            json: {
              APIConnect: "DONE",
              bank_tran_id: q.get("bank_tran_id"),
              trans_id: tranId,
              refund_ref_id: again.refund_ref_id,
              status: "processing",
              errorReason: "",
            },
          };
        }
        const refunded = state.refunds.reduce((sum, r) => sum + Number(r.amount), 0);
        const amount = Number(q.get("refund_amount"));
        if (!(amount > 0) || refunded + amount > Number(paid.amount) + 1e-9)
          return fail("Invalid refund amount");
        const refund = {
          refund_ref_id: `ref${state.refunds.length}${Date.now()}`,
          refund_trans_id: q.get("refund_trans_id")!,
          bank_tran_id: q.get("bank_tran_id")!,
          tran_id: tranId!,
          amount: q.get("refund_amount")!,
          status: "processing",
        };
        state.refunds.push(refund);
        return {
          json: {
            APIConnect: "DONE",
            bank_tran_id: q.get("bank_tran_id"),
            trans_id: tranId,
            refund_ref_id: refund.refund_ref_id,
            status: "success",
            errorReason: "",
            ...state.refundAnswer,
          },
        };
      }
      // Transaction query by tran_id
      const tranId = q.get("tran_id") ?? "";
      const rows = state.attempts.get(tranId) ?? [];
      return {
        json: {
          APIConnect: "DONE",
          no_of_trans_found: rows.length,
          element: rows.map((r) => ({
            tran_id: tranId,
            val_id: `val-${tranId}`,
            bank_tran_id: bankTranId(tranId),
            status: r.status,
            amount: r.amount,
            currency_amount: r.amount,
            currency_type: r.currency ?? "BDT",
            currency: r.currency ?? "BDT",
            card_type: "VISA-Test Bank",
            card_no: CARD_NO,
            risk_level: r.risk ?? "0",
            risk_title: r.risk === "1" ? "High" : "Safe",
          })),
        },
      };
    }
    return { status: 404, json: { message: "Not Found" } };
  }

  const server = await mockGateway([SSL_SANDBOX, SSL_LIVE], handler);
  return {
    ...server,
    state,
    /** The shopper paid (or not) on the gateway page. */
    attempt: (tranId: string, ...rows: Attempt[]) => state.attempts.set(tranId, rows),
    /**
     * The IPN SSLCOMMERZ posts for a transaction, signed the way SSLCOMMERZ signs it. `change`
     * alters fields after signing (a tampered notification); `password` signs with another key.
     */
    ipn(
      tranId: string,
      status: string,
      {
        change = {},
        password = SSL_KEYS.store_password,
      }: { change?: Record<string, string>; password?: string } = {},
    ) {
      const amount = state.sessions.get(tranId)?.amount ?? "0.00";
      const fields: Record<string, string> = {
        tran_id: tranId,
        val_id: `val-${tranId}`,
        amount,
        card_type: "VISA-Test Bank",
        store_amount: amount,
        card_no: CARD_NO,
        bank_tran_id: bankTranId(tranId),
        status,
        tran_date: "2026-12-24 10:00:00",
        currency: "BDT",
        card_issuer: "Test Bank",
        card_brand: "VISA",
        card_issuer_country: "Bangladesh",
        card_issuer_country_code: "BD",
        store_id: SSL_KEYS.store_id,
        currency_type: "BDT",
        currency_amount: amount,
        currency_rate: "1.0000",
        base_fair: "0.00",
        value_a: "",
        value_b: "",
        value_c: "",
        value_d: "",
        risk_level: "0",
        risk_title: "Safe",
        verify_key: VERIFY_KEY,
      };
      fields.verify_sign = ipnSignature(fields, password);
      return new URLSearchParams({ ...fields, ...change }).toString();
    },
  };
}
