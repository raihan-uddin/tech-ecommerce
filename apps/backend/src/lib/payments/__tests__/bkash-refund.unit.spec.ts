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
      payer: REF,
    });
    bk.only().payment.approved = true;
    expect(await settlePayment(CFG, payment_id, "2000.00")).toMatchObject({ state: "paid" });
    refund = {
      payment_id,
      trx_id: bk.only().trxId!,
      sku: REF,
      reason: "Order refund",
      known: [],
      by_hand: [],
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

  it("asks Refund Status before sending: a refund the shop does not know is adopted or refused", async () => {
    await refundPayment(CFG, { ...refund, amount: "10.00" });
    expect(bk.requests.map((r) => r.path.split("/").at(-1)).slice(-2)).toEqual([
      "status",
      "transaction",
    ]);
    const known = bk.only().refunds.map((r) => r.refundTrxId);
    const sent = () => bk.sent("/refund/payment/transaction").length;

    // Sent from the merchant panel, and the shop does not know.
    const panel = { refundTrxId: "PANEL1", refundAmount: "150.00", completedTime: "2026-01-01" };
    bk.only().refunds.push(panel);
    const other = await refundPayment(CFG, { ...refund, known, amount: "20.00" }).catch((e) => e);
    expect(other).toBeInstanceOf(GatewayError);
    expect(other).not.toBeInstanceOf(GatewayNoAnswer);
    expect(other.message).toBe(
      "bKash already sent a refund of 150.00 BDT that the shop has no record of",
    );
    expect(await refundPayment(CFG, { ...refund, known, amount: "150.00" })).toEqual({
      refund_trx_id: "PANEL1",
    });
    expect(sent()).toBe(1);

    // Recorded by hand in the shop: accounted for, so a new refund of the same amount goes out.
    const next = await refundPayment(CFG, {
      ...refund,
      known,
      by_hand: ["150.00"],
      amount: "150.00",
    });
    expect(next.refund_trx_id).not.toBe("PANEL1");
    expect(sent()).toBe(2);
  });

  it("Refund Status fails before sending: nothing is sent, and that is certain", async () => {
    bk.state.failNext.set("/refund/payment/status", "drop");
    const err = await refundPayment(CFG, { ...refund, amount: "150.00" }).catch((e) => e);
    expect(err).toBeInstanceOf(GatewayError);
    expect(err).not.toBeInstanceOf(GatewayNoAnswer);
    expect(bk.sent("/refund/payment/transaction")).toHaveLength(0);
  });

  it("no answer after bKash sent it: found by Refund Status, not sent twice", async () => {
    bk.state.failNext.set("/refund/payment/transaction", "lost");
    const sent = await refundPayment(CFG, { ...refund, amount: "150.00" });
    expect(sent.refund_trx_id).toBe(bk.only().refunds[0]!.refundTrxId);
    expect(bk.sent("/refund/payment/transaction")).toHaveLength(1);
  });

  it.each([
    ["a gateway timeout page", { message: "Endpoint request timed out" }],
    ["a system error", { externalCode: "9999", errorMessageEn: "System Error" }],
    [
      "another amount",
      { refundTransactionStatus: "Completed", refundTrxId: "X", refundAmount: "1.00" },
    ],
  ])("%s instead of an answer is not 'not sent'", async (_name, json) => {
    const path = "/refund/payment/transaction";
    // bKash did send it: Refund Status finds it.
    bk.state.answerNext.set(path, { json });
    expect(await refundPayment(CFG, { ...refund, amount: "150.00" })).toEqual({
      refund_trx_id: bk.only().refunds[0]!.refundTrxId,
    });
    // Nothing to find: unknown.
    const known = [bk.only().refunds[0]!.refundTrxId];
    bk.state.maxRefundable = "0.00";
    bk.state.answerNext.set(path, { json });
    await expect(refundPayment(CFG, { ...refund, known, amount: "150.00" })).rejects.toThrow(
      GatewayNoAnswer,
    );
  });

  it("no answer and no such refund yet: unknown, never 'not sent'", async () => {
    bk.state.failNext.set("/refund/payment/transaction", "drop");
    const none = await refundPayment(CFG, { ...refund, amount: "150.00" }).catch((e) => e);
    expect(none).toBeInstanceOf(GatewayNoAnswer);
    expect(none.message).toBe("bKash did not answer and it does not show the refund yet");
  });

  it("answer lost and Refund Status down too: unknown; a retry adopts what bKash sent", async () => {
    const path = "/refund/payment/transaction";
    // Refund Status answers before the refund is sent, and fails after it.
    bk.state.failNext.set(path, "lost");
    bk.state.statusDownAfterRefund = true;
    const lost = await refundPayment(CFG, { ...refund, amount: "150.00" }).catch((e) => e);
    expect(lost).toBeInstanceOf(GatewayNoAnswer);
    const [atBkash] = bk.only().refunds;
    expect(bk.only().refunds).toHaveLength(1);

    // Status still down on the retry: nothing is sent, the outcome stays unknown.
    const retry = { ...refund, amount: "150.00", retry: true };
    bk.state.failNext.set("/refund/payment/status", "drop");
    await expect(refundPayment(CFG, retry)).rejects.toThrow(GatewayNoAnswer);
    // Status back: the refund bKash already sent is the one, and no second one goes out.
    expect(await refundPayment(CFG, retry)).toEqual({ refund_trx_id: atBkash!.refundTrxId });
    expect(bk.sent(path)).toHaveLength(1);
  });

  it("a retry refused as a duplicate before bKash lists the refund: still unknown, adopted once listed", async () => {
    const path = "/refund/payment/transaction";
    bk.state.failNext.set(path, "lost");
    bk.state.refundsNotListedYet = true;
    bk.state.refuseDuplicates = true;
    const retry = { ...refund, amount: "150.00", retry: true };
    await expect(refundPayment(CFG, { ...retry, retry: false })).rejects.toThrow(GatewayNoAnswer);
    const refused = await refundPayment(CFG, retry).catch((e) => e);
    expect(refused).toBeInstanceOf(GatewayNoAnswer);
    expect(refused.message).toContain("bKash refused the refund (code 2999)");
    bk.state.refundsNotListedYet = false;
    expect(await refundPayment(CFG, retry)).toEqual({
      refund_trx_id: bk.only().refunds[0]!.refundTrxId,
    });
    expect(bk.only().refunds).toHaveLength(1);
  });

  it.each([
    ["is only initiated", { status: "Initiated" }],
    ["has a status we do not know", { status: "Queued" }],
    ["is completed without an id", { refundTrxId: undefined as unknown as string }],
    ["is completed without a readable amount", { refundAmount: "?" }],
  ])("a listed refund that %s: nothing is sent, and the outcome is unknown", async (_n, change) => {
    const listed = { refundTrxId: "R1", refundAmount: "150.00", completedTime: "" };
    bk.only().refunds.push({ ...listed, ...change });
    for (const amount of ["150.00", "20.00"]) {
      await expect(refundPayment(CFG, { ...refund, amount })).rejects.toBeInstanceOf(
        GatewayNoAnswer,
      );
    }
    expect(bk.sent("/refund/payment/transaction")).toHaveLength(0);
  });

  it("a listed refund that failed moved no money: the refund is sent", async () => {
    const failed = { refundTrxId: "R1", refundAmount: "150.00", completedTime: "" };
    bk.only().refunds.push({ ...failed, status: "Failed" });
    const sent = await refundPayment(CFG, { ...refund, amount: "150.00" });
    expect(sent.refund_trx_id).not.toBe("R1");
    expect(bk.sent("/refund/payment/transaction")).toHaveLength(1);
  });
});
