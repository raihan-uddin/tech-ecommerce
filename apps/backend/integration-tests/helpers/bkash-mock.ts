import { mockGateway, type MockAnswer, type MockRequest } from "./gateway-mock";

export const BKASH_SANDBOX = "https://tokenized.sandbox.bka.sh";
export const BKASH_LIVE = "https://tokenized.pay.bka.sh";

// Obviously fake values, built at run time; no real key is ever used in tests.
const fake = (name: string) => ["test", name, "0".repeat(8)].join("-");
export const BKASH_KEYS = {
  username: fake("user"),
  password: fake("pw"),
  app_key: fake("appkey"),
  app_secret: fake("appsecret"),
};
const ID_TOKEN = fake("id-token");
/** The wallet number bKash's answers carry; our code must never keep it. */
export const PAYER_WALLET = "017" + String(Math.floor(Math.random() * 1e8)).padStart(8, "0");

type Payment = {
  amount: string;
  invoice: string;
  /** The shopper entered wallet, OTP and PIN on bKash's page. */
  approved: boolean;
  /** Older than 24 hours: bKash no longer knows the id. */
  expired: boolean;
  executes: number;
  trxId?: string;
  /** `status`: what Refund Status says of it, "Completed" when left out. */
  refunds: { refundTrxId: string; refundAmount: string; completedTime: string; status?: string }[];
};

const error = (externalCode: string, errorMessageEn: string): MockAnswer => ({
  json: { internalCode: "error", externalCode, errorMessageEn, errorMessageBn: null },
});

/** bKash's clock: Bangladesh time, as its answers write it ("2026-09-20T14:47:02:000"). */
const bkashTime = (at = Date.now()) =>
  new Date(at + 6 * 3600_000).toISOString().slice(0, 19) + ":000";

/**
 * bKash tokenised checkout v2 on this machine, from https://developer.bka.sh/docs (grant token,
 * create, execute, query, refund, refund status), with the error codes of its error tables.
 * The test plays the shopper (`approved`) and breaks things (`failNext`, `reportAmount`).
 */
export async function mockBkash() {
  const payments = new Map<string, Payment>();
  const state = {
    payments,
    grants: 0,
    /**
     * How the next call to a path ending in the key goes wrong, once. "drop": bKash never got
     * it. "lost": bKash did it, and the answer never arrives (the caller times out).
     */
    failNext: new Map<string, "drop" | "lost">(),
    /** The next call to a path ending in the key is done, and answered with this instead. Once. */
    answerNext: new Map<string, MockAnswer>(),
    /** Every call fails to answer. */
    down: false,
    /** Refund Status gives no answer the next time it is asked after a refund call. Once. */
    statusDownAfterRefund: false,
    /** Refund Status answers, but leaves out refunds bKash has just taken. */
    refundsNotListedYet: false,
    /** bKash refuses the same refund within 10 minutes. */
    refuseDuplicates: false,
    /** What Query Payment reports as the amount (a payment that does not match its order). */
    reportAmount: undefined as string | undefined,
    /** The most bKash lets a transaction refund in all (`maxRefundableAmount`). */
    maxRefundable: undefined as string | undefined,
  };

  const handler = (req: MockRequest): MockAnswer => {
    if (state.down) return "drop";
    if (state.statusDownAfterRefund && req.path.endsWith("/refund/payment/transaction")) {
      state.statusDownAfterRefund = false;
      state.failNext.set("/refund/payment/status", "drop");
    }
    for (const [suffix, how] of state.failNext) {
      if (req.path.endsWith(suffix)) {
        state.failNext.delete(suffix);
        if (how === "drop") return "drop";
        run(req);
        return "hang";
      }
    }
    for (const [suffix, answer] of state.answerNext) {
      if (!req.path.endsWith(suffix)) continue;
      state.answerNext.delete(suffix);
      run(req);
      return answer;
    }
    return run(req);
  };

  function run(req: MockRequest): MockAnswer {
    const path = req.path.replace("/v2/tokenized-checkout", "");
    const body = JSON.parse(req.body || "{}") as Record<string, string>;
    if (path === "/auth/grant-token") {
      const ok =
        req.headers.username === BKASH_KEYS.username &&
        req.headers.password === BKASH_KEYS.password &&
        body.app_key === BKASH_KEYS.app_key &&
        body.app_secret === BKASH_KEYS.app_secret;
      if (!ok) {
        return {
          json: {
            statusCode: "9999",
            statusMessage: "Invalid or unrecognized access credentials.",
          },
        };
      }
      state.grants++;
      return {
        json: {
          statusCode: "0000",
          statusMessage: "Successful",
          token_type: "Bearer",
          id_token: ID_TOKEN,
          refresh_token: fake("refresh-token"),
          expires_in: 3600,
        },
      };
    }
    if (req.headers.authorization !== ID_TOKEN)
      return { status: 401, json: { message: "Unauthorized" } };
    if (req.headers["x-app-key"] !== BKASH_KEYS.app_key) return error("2001", "Invalid App Key");

    if (path === "/payment/create") {
      if (body.currency !== "BDT") return error("2007", "Invalid currency.");
      if (body.intent !== "sale") return error("2008", "Invalid intent");
      if (!/^\d+\.\d{2}$/.test(body.amount ?? "")) return error("2006", "Invalid amount");
      if (!body.callbackURL) return error("2049", "Invalid Merchant Callback URL");
      const id = `TR0011mock${payments.size}${Date.now()}`;
      payments.set(id, {
        amount: body.amount!,
        invoice: body.merchantInvoiceNumber!,
        approved: false,
        expired: false,
        executes: 0,
        refunds: [],
      });
      const signature = "vwJk5FkL4i";
      const back = (status: string) =>
        `${body.callbackURL}?paymentID=${id}&status=${status}&signature=${signature}`;
      return {
        json: {
          paymentId: id,
          bkashURL: `https://sandbox.payment.bkash.com/?paymentId=${id}&hash=mock&mode=0011&apiVersion=v2/`,
          callbackURL: body.callbackURL,
          successCallbackURL: back("success"),
          failureCallbackURL: back("failure"),
          cancelledCallbackURL: back("cancel"),
          amount: body.amount,
          intent: "sale",
          currency: "BDT",
          paymentCreateTime: bkashTime() + " GMT+0600",
          transactionStatus: "Initiated",
          merchantInvoiceNumber: body.merchantInvoiceNumber,
          signature,
        },
      };
    }

    const payment = payments.get(body.paymentId ?? "");
    if (!payment || payment.expired) return error("2002", "Invalid Payment ID");
    const maxRefundable = state.maxRefundable ?? payment.amount;

    if (path === "/payment/execute") {
      // A payment id can be executed once, whatever the result.
      if (++payment.executes > 1) {
        return error(
          payment.trxId ? "2062" : "2056",
          payment.trxId ? "The payment has already been completed" : "Invalid Payment State",
        );
      }
      if (!payment.approved) return error("2056", "Invalid Payment State");
      payment.trxId = `TRX${payments.size}${Date.now() % 100000}`;
      return {
        json: {
          paymentId: body.paymentId,
          trxId: payment.trxId,
          transactionStatus: "Completed",
          amount: payment.amount,
          currency: "BDT",
          intent: "sale",
          paymentExecuteTime: bkashTime() + " GMT+0600",
          merchantInvoiceNumber: payment.invoice,
          payerType: "Customer",
          payerAccount: PAYER_WALLET,
          maxRefundableAmount: maxRefundable,
        },
      };
    }
    if (path === "/query/payment") {
      return {
        json: {
          paymentId: body.paymentId,
          verificationStatus: payment.approved ? "Complete" : "Incomplete",
          payerAccount: PAYER_WALLET,
          payerType: "Customer",
          amount: state.reportAmount ?? payment.amount,
          currency: "BDT",
          intent: "sale",
          merchantInvoice: payment.invoice,
          transactionStatus: payment.trxId ? "Completed" : "Initiated",
          ...(payment.trxId && { trxId: payment.trxId }),
          maxRefundableAmount: maxRefundable,
        },
      };
    }

    if (!payment.trxId) return error("2127", "Transaction not yet completed");
    if (body.trxId !== payment.trxId) return error("2077", "Invalid TrxID");
    if (path === "/refund/payment/transaction") {
      if (!body.sku) return error("2073", "Invalid SKU");
      if (!body.reason) return error("2078", "Invalid Reason");
      if (
        state.refuseDuplicates &&
        payment.refunds.some((r) => Number(r.refundAmount) === Number(body.refundAmount))
      ) {
        // Made up: bKash's documents name the rule but not its code (see the go-live runbook).
        return error("2999", "Duplicate refund");
      }
      const refunded = payment.refunds.reduce((sum, r) => sum + Number(r.refundAmount), 0);
      const amount = Number(body.refundAmount);
      if (!(amount > 0) || refunded + amount > Number(maxRefundable) + 1e-9) {
        return error("2072", "Refund amount not valid");
      }
      const refund = {
        refundTrxId: `RFD${payment.refunds.length}${Date.now() % 100000}`,
        refundAmount: amount.toFixed(2),
        completedTime: bkashTime(),
      };
      payment.refunds.push(refund);
      return {
        json: {
          originalTrxId: payment.trxId,
          refundTrxId: refund.refundTrxId,
          refundTransactionStatus: "Completed",
          originalTrxAmount: payment.amount,
          refundAmount: refund.refundAmount,
          currency: "BDT",
          completedTime: refund.completedTime + " GMT+0600",
          sku: body.sku,
          reason: body.reason,
        },
      };
    }
    if (path === "/refund/payment/status") {
      return {
        json: {
          originalTrxId: payment.trxId,
          originalTrxAmount: payment.amount,
          originalTrxCompletedTime: bkashTime() + " GMT+0600",
          refundTransactions: (state.refundsNotListedYet ? [] : payment.refunds).map(
            ({ status, ...r }) => ({ ...r, refundTransactionStatus: status ?? "Completed" }),
          ),
        },
      };
    }
    return { status: 404, json: { message: "Not Found" } };
  }

  const server = await mockGateway([BKASH_SANDBOX, BKASH_LIVE], handler);
  return {
    ...server,
    state,
    /** The only payment created so far (most tests have one). */
    only() {
      const [entry] = [...payments.entries()];
      if (!entry || payments.size !== 1)
        throw new Error(`expected one payment, have ${payments.size}`);
      return { id: entry[0], ...entry[1], payment: entry[1] };
    },
  };
}
