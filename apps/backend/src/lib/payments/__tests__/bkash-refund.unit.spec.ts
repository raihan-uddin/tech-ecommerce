import { BKASH_KEYS, mockBkash } from "../../../../integration-tests/helpers/bkash-mock";
import {
  createPayment,
  refundPayment,
  refundStatus,
  resetBkashTokens,
  settlePayment,
  type BkashConfig,
} from "../bkash";
import { GatewayError } from "../gateways";

// bKash Refund API v2 (https://developer.bka.sh/docs/refund) against the mock gateway on this
// machine. Fake keys; no request leaves the test.
const CFG: BkashConfig = { mode: "sandbox", ...BKASH_KEYS };
const REF = "01JABCDEFGHJKMNPQRSTVWXYZ0";

describe("bKash refunds", () => {
  let bk: Awaited<ReturnType<typeof mockBkash>>;
  let refund: { payment_id: string; trx_id: string; sku: string; reason: string; known: string[] };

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
    refund = { payment_id, trx_id: bk.only().trxId!, sku: REF, reason: "Order refund", known: [] };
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
    expect(err.message).toBe("bKash refused the refund (code 2072)");
    await expect(
      refundPayment(CFG, { ...refund, trx_id: "WRONG", amount: "1.00" }),
    ).rejects.toThrow("code 2077");
  });

  it("no answer: only a new refund of this amount, completed just now, counts as sent", async () => {
    // An older refund of the same amount (sent from the merchant panel) is not this one.
    bk.only().refunds.push({
      refundTrxId: "OLDPANEL1",
      refundAmount: "150.00",
      completedTime: "2026-01-01T10:00:00:000",
    });
    bk.state.failNext.set("/refund/payment/transaction", "drop");
    await expect(refundPayment(CFG, { ...refund, amount: "150.00" })).rejects.toThrow(
      "bKash did not answer and reports no such refund",
    );
    expect(bk.only().refunds).toHaveLength(1);

    // bKash sent it and the answer was lost: found by Refund Status, not sent twice.
    bk.state.failNext.set("/refund/payment/transaction", "lost");
    const sent = await refundPayment(CFG, { ...refund, amount: "150.00" });
    expect(sent.refund_trx_id).not.toBe("OLDPANEL1");
    expect(bk.only().refunds).toHaveLength(2);
    // One we already recorded is not counted again.
    bk.state.failNext.set("/refund/payment/transaction", "drop");
    await expect(
      refundPayment(CFG, { ...refund, amount: "150.00", known: [sent.refund_trx_id] }),
    ).rejects.toThrow(GatewayError);
  });

  it("bKash down: it throws, so nothing is recorded", async () => {
    bk.state.down = true;
    await expect(refundPayment(CFG, { ...refund, amount: "150.00" })).rejects.toThrow(GatewayError);
  });
});
