import { courierName } from "../../workflows/hooks/shipment-courier";
import { publicOrderMetadata } from "../order-privacy";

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

  it("drops who packed, shipped, captured or refunded, and keeps how a line is sold (issue 1736)", () => {
    expect(
      publicOrderMetadata({
        order: {
          items: [{ sale_unit: { sold_by: "metre" } }],
          fulfillments: [{ id: "f1", created_by: "user_a", marked_shipped_by: "user_b" }],
          payments: [{ captures: [{ amount: 5, created_by: "user_a" }], refunds: [] }],
        },
      }),
    ).toEqual({
      order: {
        items: [{ sale_unit: { sold_by: "metre" } }],
        fulfillments: [{ id: "f1" }],
        payments: [{ captures: [{ amount: 5 }], refunds: [] }],
      },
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
