import { courierName } from "../../workflows/hooks/shipment-courier";
import { customerFacing, customerFacingAnswers, publicOrderMetadata } from "../order-privacy";

describe("store order metadata allowlist", () => {
  it("keeps courier and pickup_ready.at only, at any depth", () => {
    const body = {
      order: {
        id: "o1",
        metadata: {
          cod_call: [{ note: "x", staff_email: "s@x.test" }],
          pickup_ready: { at: "t", by: "s@x.test" },
          anything_new: 1,
        },
        items: [{ id: "i1", metadata: { cod_call: [], erp_id: 7 } }],
        fulfillments: [{ id: "f1", metadata: { courier: "RedX", internal: "y" } }],
      },
    };
    expect(publicOrderMetadata(body)).toEqual({
      order: {
        id: "o1",
        metadata: { pickup_ready: { at: "t" } },
        items: [{ id: "i1", metadata: {} }],
        fulfillments: [{ id: "f1", metadata: { courier: "RedX" } }],
      },
    });
    expect(publicOrderMetadata({ order: { metadata: null } })).toEqual({
      order: { metadata: null },
    });
  });

  it("keeps the delivery milestones' times and ETA, never who set them (issue 789)", () => {
    const body = {
      order: {
        metadata: {
          tracking: {
            packed_at: "2026-12-22T04:00:00.000Z",
            packed_by: "user_staff",
            out_for_delivery_at: null,
            out_for_delivery_by: null,
            eta: "2026-12-24",
            extra: "x",
          },
        },
      },
    };
    expect(publicOrderMetadata(body)).toEqual({
      order: {
        metadata: {
          tracking: {
            packed_at: "2026-12-22T04:00:00.000Z",
            out_for_delivery_at: null,
            eta: "2026-12-24",
          },
        },
      },
    });
    expect(JSON.stringify(publicOrderMetadata(body))).not.toContain("user_staff");
  });

  it("keeps the payment fee line's method and percent (issue 494)", () => {
    expect(
      publicOrderMetadata({
        items: [{ metadata: { payment_fee: { code: "bkash", percent: 2, staff: "x" } } }],
      }),
    ).toEqual({ items: [{ metadata: { payment_fee: { code: "bkash", percent: 2 } } }] });
  });

  it("prototype keys are never public (no `in` lookup)", () => {
    const metadata = JSON.parse(
      '{"toString":"x","constructor":"y","valueOf":"z","__proto__":{"a":1},"courier":"RedX"}',
    );
    expect(publicOrderMetadata({ order: { metadata } })).toEqual({
      order: { metadata: { courier: "RedX" } },
    });
  });
});

describe("shipment courier name", () => {
  it("trims, and ignores empty, non-string or over-60-character values", () => {
    expect(courierName("  Steadfast ")).toBe("Steadfast");
    expect(courierName("")).toBeNull();
    expect(courierName("   ")).toBeNull();
    expect(courierName(5)).toBeNull();
    expect(courierName(undefined)).toBeNull();
    expect(courierName("x".repeat(61))).toBeNull();
  });
});

describe("store answers carry only customer-facing order fields", () => {
  const order = {
    id: "o1",
    total: 5000,
    metadata: { anything_new: 1, pickup_ready: { at: "t", by: "x" } },
    fulfillments: [{ id: "f1", created_by: "x", shipped_at: "t" }],
  };
  const publicOrder = {
    id: "o1",
    total: 5000,
    metadata: { pickup_ready: { at: "t" } },
    fulfillments: [{ id: "f1", shipped_at: "t" }],
  };

  it("reduces an order wherever it is nested", () => {
    expect(
      customerFacing({
        type: "order",
        order,
        customer: { id: "c1", created_by: "x", metadata: { mine: 1 }, orders: [order] },
        returns: [{ id: "r1", created_by: "x", order }],
        order_change: { id: "ch1", requested_by: "x", confirmed_by: "x", order },
      }),
    ).toEqual({
      type: "order",
      order: publicOrder,
      customer: { id: "c1", metadata: { mine: 1 }, orders: [publicOrder] },
      returns: [{ id: "r1", order: publicOrder }],
      order_change: { id: "ch1", order: publicOrder },
    });
  });

  it("a payment session keeps its data and leaves out its context, wherever it is nested", () => {
    const session = { id: "s1", data: { redirect_url: "u" }, context: { any: 1 } };
    const collection = { id: "pc1", payment_sessions: [session] };
    const shown = { id: "pc1", payment_sessions: [{ id: "s1", data: { redirect_url: "u" } }] };
    expect(
      customerFacing({
        cart: { payment_collection: collection },
        payment_collection: collection,
        order: { payment_collections: [collection] },
        payments: [{ payment_session: session }],
      }),
    ).toEqual({
      cart: { payment_collection: shown },
      payment_collection: shown,
      order: { payment_collections: [shown] },
      payments: [{ payment_session: { id: "s1", data: { redirect_url: "u" } } }],
    });
  });

  it("changes nothing else: products, carts, customers, reviews, lists and settings", () => {
    const big = { numeric_: 5000, raw_: { value: "5000" }, toJSON: () => 5000 };
    const answers = [
      {
        products: [
          {
            id: "p1",
            created_at: new Date(0),
            metadata: { warranty: "24", created_by: "Hikvision", order: { rank: 1 } },
            attributes: [{ key: "created_by", label: "Made by", value: "Hikvision" }],
            variants: [{ id: "v1", calculated_price: { calculated_amount: big }, sale_unit: null }],
          },
        ],
        count: 1,
        order: "-created_at",
      },
      {
        cart: {
          id: "cart1",
          total: big,
          metadata: { note: "Call first", locale: "bn" },
          items: [{ id: "i1", metadata: { package: { id: "k1" } } }],
          shipping_address: { first_name: "Test", metadata: null },
          payment_collection: { payment_sessions: [{ id: "s1", data: { redirect_url: "u" } }] },
        },
      },
      { customer: { id: "c1", metadata: { signed_up_with: "google" }, addresses: [] } },
      { reviews: [{ id: "r1", author: "Rahim", created_at: "t", mine: true, rating: 5 }] },
      { facets: [{ code: "brand", values: [{ value: "a", count: 2 }] }], business: { phone: "1" } },
      { type: "not_found", message: "Not found" },
      [],
      null,
      undefined,
      "text",
      0,
    ];
    for (const body of answers) {
      expect(customerFacing(body)).toEqual(body);
      expect(JSON.stringify(customerFacing(body))).toBe(JSON.stringify(body));
    }
  });

  it("filters the JSON answer only: a file or an empty answer is not touched", () => {
    const sent: unknown[] = [];
    const res = { json: (b: unknown) => sent.push(b), send: jest.fn(), end: jest.fn() };
    const { send, end } = res;
    const next = jest.fn();
    customerFacingAnswers({} as never, res as never, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect([res.send, res.end]).toEqual([send, end]);
    res.json({ order });
    expect(sent).toEqual([{ order: publicOrder }]);
  });
});
