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
  it("opens only its order, and only for 30 minutes", () => {
    const now = Date.parse(T);
    const token = orderCancelToken("order_1", now);
    expect(validOrderCancelToken("order_1", token, now)).toBe(true);
    expect(validOrderCancelToken("order_2", token, now)).toBe(false);
    expect(validOrderCancelToken("order_1", token, now + 29 * 60_000)).toBe(true);
    expect(validOrderCancelToken("order_1", token, now + 31 * 60_000)).toBe(false);
    const [exp, mac] = token.split(".");
    expect(validOrderCancelToken("order_1", `${Number(exp) + 3600}.${mac}`, now)).toBe(false);
    for (const bad of [undefined, "", "abc", `${exp}.zz`]) {
      expect(validOrderCancelToken("order_1", bad, now)).toBe(false);
    }
  });
});
