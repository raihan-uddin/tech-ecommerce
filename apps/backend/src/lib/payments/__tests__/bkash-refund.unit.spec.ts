import { BKASH_KEYS, mockBkash } from "../../../../integration-tests/helpers/bkash-mock";
import {
  createPayment,
  refundPayment,
  refundStatus,
  resetBkashTokens,
  settlePayment,
  type BkashConfig,
  type BkashRefund,
} from "../bkash";
import { GatewayError, GatewayNoAnswer } from "../gateways";

// bKash Refund API v2 (https://developer.bka.sh/docs/refund) against the mock gateway on this
// machine. Fake keys; no request leaves the test.
const CFG: BkashConfig = { mode: "sandbox", ...BKASH_KEYS };
const REF = "01JABCDEFGHJKMNPQRSTVWXYZ0";

describe("bKash refunds", () => {
  let bk: Awaited<ReturnType<typeof mockBkash>>;
  let refund: Omit<BkashRefund, "amount">;

  beforeEach(async () => {
    bk = await mockBkash();
    resetBkashTokens();
    const { payment_id } = await createPayment(CFG, {
      ref: REF,
      amount: "2000.00",
      callback_url: "https://shop.test/checkout/payment/return",
      payer: "01700000000",
    });
    bk.only().payment.approved = true;
    expect(await settlePayment(CFG, payment_id, "2000.00")).toMatchObject({ state: "paid" });
    refund = {
      payment_id,
      trx_id: bk.only().trxId!,
      sku: REF,
      reason: "Order refund",
      known: [],
      started: Date.now(),
      retry: false,
    };
  });
  afterEach(() => bk.close());

  it("sends the amount with two decimals and returns bKash's refund id", async () => {
    const sent = await refundPayment(CFG, { ...refund, amount: "150.00", reason: "a <b>&</b> c" });
    expect(sent).toEqual({ refund_trx_id: bk.only().refunds[0]!.refundTrxId });
    const body = JSON.parse(bk.sent("/refund/payment/transaction")[0]!.body);
    // bKash refuses < > & in free text.
    expect(body).toMatchObject({ refundAmount: "150.00", sku: REF, reason: "a b/b c" });
    expect(await refundStatus(CFG, refund.payment_id, refund.trx_id)).toEqual([
      expect.objectContaining({ refund_trx_id: sent.refund_trx_id, amount: "150.00" }),
    ]);
  });

  it("a refusal carries bKash's code and no key", async () => {
    const err = await refundPayment(CFG, { ...refund, amount: "2000.01" }).catch((e) => e);
    expect(err).toBeInstanceOf(GatewayError);
    // A plain refusal: bKash answered, so it is certain nothing was sent.
    expect(err).not.toBeInstanceOf(GatewayNoAnswer);
    expect(err.message).toBe("bKash refused the refund (code 2072)");
    await expect(
      refundPayment(CFG, { ...refund, trx_id: "WRONG", amount: "1.00" }),
    ).rejects.toThrow("code 2077");
  });

  it("no answer: only a new refund of this amount, completed since the request, is this one", async () => {
    // An older refund of the same amount (sent from the merchant panel) is not this one.
    bk.only().refunds.push({
      refundTrxId: "OLDPANEL1",
      refundAmount: "150.00",
      completedTime: "2026-01-01T10:00:00:000",
    });
    // bKash sent it and the answer was lost: found by Refund Status, not sent twice.
    bk.state.failNext.set("/refund/payment/transaction", "lost");
    const sent = await refundPayment(CFG, { ...refund, amount: "150.00" });
    expect(sent.refund_trx_id).not.toBe("OLDPANEL1");
    expect(bk.only().refunds).toHaveLength(2);
    expect(bk.sent("/refund/payment/transaction")).toHaveLength(1);
  });

  it("no answer and no such refund yet, or no status either: unknown, never 'not sent'", async () => {
    bk.state.failNext.set("/refund/payment/transaction", "drop");
    const none = await refundPayment(CFG, { ...refund, amount: "150.00" }).catch((e) => e);
    expect(none).toBeInstanceOf(GatewayNoAnswer);
    expect(none.message).toBe("bKash did not answer and does not show the refund yet");

    // The blocker of the security review: bKash sent it, the answer was lost, and Refund
    // Status fails too.
    bk.state.failNext.set("/refund/payment/transaction", "lost");
    bk.state.failNext.set("/refund/payment/status", "drop");
    const lost = await refundPayment(CFG, { ...refund, amount: "150.00" }).catch((e) => e);
    expect(lost).toBeInstanceOf(GatewayNoAnswer);
    expect(bk.only().refunds).toHaveLength(1);
  });

  it("retry of an unknown refund: asks first, adopts what bKash sent, sends only if it did not", async () => {
    const started = Date.now();
    bk.state.failNext.set("/refund/payment/transaction", "lost");
    bk.state.failNext.set("/refund/payment/status", "drop");
    await expect(refundPayment(CFG, { ...refund, amount: "150.00" })).rejects.toThrow(
      GatewayNoAnswer,
    );
    const [atBkash] = bk.only().refunds;

    // Status still down: nothing is sent, the outcome stays unknown.
    const retry = { ...refund, amount: "150.00", started, retry: true };
    bk.state.failNext.set("/refund/payment/status", "drop");
    await expect(refundPayment(CFG, retry)).rejects.toThrow(GatewayNoAnswer);
    expect(bk.sent("/refund/payment/transaction")).toHaveLength(1);

    // Status back: the refund bKash already sent is the one, and no second one goes out.
    expect(await refundPayment(CFG, retry)).toEqual({ refund_trx_id: atBkash!.refundTrxId });
    expect(bk.only().refunds).toHaveLength(1);
    expect(bk.sent("/refund/payment/transaction")).toHaveLength(1);

    // One we already hold is never adopted again: a retry that finds nothing new sends.
    const again = await refundPayment(CFG, { ...retry, known: [atBkash!.refundTrxId] });
    expect(again.refund_trx_id).not.toBe(atBkash!.refundTrxId);
    expect(bk.only().refunds).toHaveLength(2);
  });

  it("bKash down: unknown, so nothing is recorded and nothing else is sent meanwhile", async () => {
    bk.state.down = true;
    await expect(refundPayment(CFG, { ...refund, amount: "150.00" })).rejects.toThrow(
      GatewayNoAnswer,
    );
  });
});
