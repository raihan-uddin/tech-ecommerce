import { orderCancelToken, validOrderCancelToken } from "../order-access";
import { cancelBlock, customerCancelOf, type CancelRow } from "../order-cancel";

// Customer self-cancel (issue 1554): allowed until staff pack the order.

const T = "2026-12-22T04:00:00.000Z";
const row = (over: Partial<CancelRow> = {}): CancelRow => ({
  status: "pending",
  metadata: null,
  fulfillments: [],
  payment_collections: [{ payments: [{ captured_at: null, canceled_at: null }] }],
  ...over,
});

describe("cancelBlock", () => {
  it("a placed COD order (payment authorised, not captured) can be cancelled", () => {
    expect(cancelBlock(row())).toBeNull();
    // An ETA alone is not packing; a cancelled fulfilment does not count.
    expect(cancelBlock(row({ metadata: { tracking: { eta: "2026-12-24" } } }))).toBeNull();
    expect(cancelBlock(row({ fulfillments: [{ canceled_at: T }] }))).toBeNull();
  });

  it("refused once packed, out for delivery, ready for pickup, fulfilled, completed", () => {
    for (const over of [
      { metadata: { tracking: { packed_at: T } } },
      { metadata: { tracking: { out_for_delivery_at: T } } },
      { metadata: { pickup_ready: { at: T } } },
      { fulfillments: [{ canceled_at: null }] },
      { status: "completed" },
      { status: "archived" },
    ]) {
      expect(cancelBlock(row(over))).toBe("packed");
    }
  });

  it("already cancelled, and a captured (online) payment", () => {
    expect(cancelBlock(row({ status: "canceled" }))).toBe("canceled");
    expect(
      cancelBlock(
        row({ payment_collections: [{ payments: [{ captured_at: T, canceled_at: null }] }] }),
      ),
    ).toBe("paid_online");
    // A partial capture leaves captured_at empty (security review M1).
    expect(
      cancelBlock(
        row({
          payment_collections: [
            { payments: [{ captured_at: null, canceled_at: null, captures: [{ id: "capt_1" }] }] },
          ],
        }),
      ),
    ).toBe("paid_online");
    // A cancelled payment does not count.
    expect(
      cancelBlock(
        row({
          payment_collections: [
            { payments: [{ captured_at: null, canceled_at: T, captures: [{ id: "capt_1" }] }] },
          ],
        }),
      ),
    ).toBeNull();
    // Packed wins over paid: the customer is told it is too late.
    expect(
      cancelBlock(
        row({
          metadata: { tracking: { packed_at: T } },
          payment_collections: [{ payments: [{ captured_at: T }] }],
        }),
      ),
    ).toBe("packed");
  });
});

describe("customerCancelOf", () => {
  it("reads the stored value; anything malformed is none", () => {
    expect(customerCancelOf(null)).toBeNull();
    expect(customerCancelOf({ customer_cancel: "x" })).toBeNull();
    expect(
      customerCancelOf({ customer_cancel: { at: T, by: "guest", reason: "  ", outcome: "x" } }),
    ).toEqual({ at: T, by: "guest", reason: null, outcome: "cancelled" });
  });
});

describe("guest cancel token", () => {
  it("opens only its order, only for 30 minutes, and only while the order is unchanged", () => {
    const now = Date.parse(T);
    const at = "2026-12-22T03:00:00.000Z";
    const token = orderCancelToken("order_1", at, now);
    expect(validOrderCancelToken("order_1", at, token, now)).toBe(true);
    // The same moment as a Date (query.graph may return either).
    expect(validOrderCancelToken("order_1", new Date(at), token, now)).toBe(true);
    expect(validOrderCancelToken("order_2", at, token, now)).toBe(false);
    expect(validOrderCancelToken("order_1", at, token, now + 29 * 60_000)).toBe(true);
    expect(validOrderCancelToken("order_1", at, token, now + 31 * 60_000)).toBe(false);
    // Any change to the order (security review L2).
    expect(validOrderCancelToken("order_1", "2026-12-22T03:00:01.000Z", token, now)).toBe(false);
    const [exp, mac] = token.split(".");
    expect(validOrderCancelToken("order_1", at, `${Number(exp) + 3600}.${mac}`, now)).toBe(false);
    for (const bad of [undefined, "", "abc", `${exp}.zz`]) {
      expect(validOrderCancelToken("order_1", at, bad, now)).toBe(false);
    }
  });
});
