import { createRequire } from "node:module";
import { BigNumber } from "@medusajs/framework/utils";
import { courierName } from "../../workflows/hooks/shipment-courier";
import { customerFacing, customerFacingAnswers, publicOrderMetadata } from "../order-privacy";

// Medusa's inventory module and the links between its modules, as this version ships them.
const inventoryPath = require.resolve("@medusajs/medusa/inventory");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const inventoryModule = require(inventoryPath).default;
const linksPath = createRequire(inventoryPath).resolve("@medusajs/link-modules");
type Link = {
  relationships?: { serviceName: string }[];
  extends?: {
    serviceName: string;
    fieldAlias?: Record<string, unknown>;
    relationship: { alias: string };
  }[];
};
const linkDefinitions = createRequire(linksPath)("./definitions") as Record<string, Link>;
const SCALARS = new Set(["ID", "String", "Int", "Float", "Boolean", "DateTime", "JSON"]);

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

  it("stock_short: no once it is solved, without who or when (issue 2169)", () => {
    const metadata = {
      stock_short: [{ title: "Camera", short: 2 }],
      stock_short_solved: { at: "2026-12-25T00:00:00.000Z", by: "user_1" },
      use_reserved_pieces: { at: "2026-12-25T00:00:00.000Z", by: "user_1" },
    };
    const once = publicOrderMetadata({ order: { metadata } });
    expect(once).toEqual({ order: { metadata: { stock_short: false } } });
    expect(publicOrderMetadata(once)).toEqual(once);
  });

  it("stock_short: only yes or no, also when the answer is reduced twice (issue 1820)", () => {
    const short = { order: { metadata: { stock_short: [{ title: "Camera", short: 2 }] } } };
    const once = publicOrderMetadata(short);
    expect(once).toEqual({ order: { metadata: { stock_short: true } } });
    expect(publicOrderMetadata(once)).toEqual(once);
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

  it("keeps when the order was packed and the ETA, never who set them nor the old mark", () => {
    const body = {
      order: {
        metadata: {
          tracking: {
            packed_at: "2026-12-22T04:00:00.000Z",
            packed_by: "user_staff",
            out_for_delivery_at: "2026-12-23T04:00:00.000Z",
            out_for_delivery_by: "user_staff",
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

  it("a payment session keeps only its payment page, a payment no data, at any depth", () => {
    const open = { id: "s1", provider_id: "pp_bkash_default", status: "pending" };
    const session = { ...open, data: { redirect_url: "u", ref: "r" }, context: { any: 1 } };
    const payment = { id: "p1", amount: 5, data: { ref: "r" } };
    const collection = { id: "pc1", payment_sessions: [session], payments: [payment] };
    const publicSession = { ...open, data: { redirect_url: "u" } };
    const shown = {
      id: "pc1",
      payment_sessions: [publicSession],
      payments: [{ id: "p1", amount: 5, data: {} }],
    };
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
      payments: [{ payment_session: publicSession }],
    });
  });

  it("a credit line keeps its amount, without its references, on an order and on a cart", () => {
    const line = { id: "cl1", amount: new BigNumber(100) };
    const credit_lines = [{ ...line, reference: "x", reference_id: "x", metadata: { note: "x" } }];
    const shown = { credit_lines: [{ ...line, amount: 100 }] };
    expect(
      customerFacing({
        cart: { credit_lines },
        order: { credit_lines },
        customer: { orders: [{ credit_lines }] },
        items: [{ reference: "kept", reference_id: "kept" }],
      }),
    ).toEqual({
      cart: shown,
      order: shown,
      customer: { orders: [shown] },
      items: [{ reference: "kept", reference_id: "kept" }],
    });
  });

  it("changes nothing else: products, carts, customers, reviews, lists and settings", () => {
    const big = new BigNumber(5000);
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
          payment_collection: { payment_sessions: [{ id: "s1", status: "pending" }] },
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
      expect(JSON.stringify(customerFacing(body))).toBe(JSON.stringify(body));
    }
  });

  it.each([
    ["customerFacing", customerFacing],
    ["publicOrderMetadata", publicOrderMetadata],
  ])("%s keeps numbers as numbers and dates as dates", (_name, filter) => {
    const answer = filter({
      order: {
        total: new BigNumber(4580),
        created_at: new Date(0),
        items: [{ quantity: new BigNumber("2.5"), detail: { quantity: new BigNumber(2) } }],
        payment_collections: [
          {
            payment_sessions: [{ amount: new BigNumber(4580) }],
            payments: [{ refunds: [{ amount: new BigNumber("99.5") }] }],
          },
        ],
      },
    });
    expect(JSON.parse(JSON.stringify(answer))).toEqual({
      order: {
        total: 4580,
        created_at: "1970-01-01T00:00:00.000Z",
        items: [{ quantity: 2.5, detail: { quantity: 2 } }],
        payment_collections: [
          { payment_sessions: [{ amount: 4580 }], payments: [{ refunds: [{ amount: 99.5 }] }] },
        ],
      },
    });
  });

  it("filters what an object with its own JSON form writes", () => {
    class Entity {
      constructor(private readonly row: object) {}
      toJSON() {
        return this.row;
      }
    }
    const session = new Entity({ id: "s1", amount: new BigNumber(5), context: { any: 1 } });
    const body = {
      order: new Entity({ ...order, payment_sessions: [session] }),
      fulfillments: [new Entity({ id: "f1", created_by: "x" })],
      payment_sessions: [session],
    };
    const sessions = [{ id: "s1", amount: 5 }];
    expect(customerFacing(body)).toEqual({
      order: { ...publicOrder, payment_sessions: sessions },
      fulfillments: [{ id: "f1" }],
      payment_sessions: sessions,
    });
    expect(publicOrderMetadata({ order: new Entity(order) })).toEqual({ order: publicOrder });
  });

  it("an order without a number has display_id null, at any depth (issue 2271)", () => {
    const body = (display_id: number | null) => ({
      display_id,
      cart: { id: "c1", order: { display_id } },
      customer: { orders: [{ id: "o1", display_id }] },
      returns: [{ display_id: 3, order: { display_id } }],
    });
    expect(customerFacing(body(-12))).toEqual(body(null));
    expect(customerFacing(body(12))).toEqual(body(12));
  });

  it("a public answer carries only the stock state, at any depth", () => {
    const variant = {
      id: "v1",
      inventory_quantity: 7,
      inventory_items: [{ inventory: { location_levels: [{ stocked_quantity: 7 }] } }],
      location_levels: [],
    };
    const shown = { id: "v1", stock_state: "in" };
    expect(
      customerFacing({
        products: [{ stock_state: "low", low_stock_qty: 2, variants: [{ ...variant, ...shown }] }],
        order: { items: [{ quantity: 2, variant }] },
      }),
    ).toEqual({
      products: [{ stock_state: "low", low_stock_qty: 2, variants: [shown] }],
      order: { items: [{ quantity: 2, variant: { id: "v1" } }] },
    });
  });

  it("covers every stock name Medusa has, also one a later version adds", () => {
    const { schema, alias } = inventoryModule.service.prototype.__joinerConfig() as {
      schema: string;
      alias: { name: string[] }[];
    };
    const names = new Set(alias.flatMap((a) => a.name));
    for (const [, type, body] of schema.matchAll(/type (\w+) \{([^}]*)\}/g)) {
      for (const [, field, of] of body!.matchAll(/(\w+): \[?(\w+)/g)) {
        // A cart line has a `quantity` too; a reservation's goes with the reservation.
        if (type === "ReservationItem" && field === "quantity") continue;
        if (of === "Float") names.add(field!).add(`raw_${field}`);
        else if (/^[A-Z]/.test(of!) && !SCALARS.has(of!)) names.add(field!);
      }
    }
    // The names a variant reaches it by.
    const extended = Object.values(linkDefinitions)
      .filter((link) => link.relationships?.some((r) => r.serviceName === "inventory"))
      .flatMap((link) => link.extends ?? [])
      .filter((e) => e.serviceName !== "inventory");
    for (const e of extended) {
      names.add(e.relationship.alias);
      for (const name of Object.keys(e.fieldAlias ?? {})) names.add(name);
    }
    expect([...names]).toEqual(
      expect.arrayContaining([
        "inventory",
        "inventory_items",
        "reservations",
        "available_quantity",
      ]),
    );
    const kept = [...names].filter((n) => n in (customerFacing({ [n]: 57 }) as object));
    expect(kept).toEqual([]);
  });

  it.each([
    [{ order: "variants.inventory.stocked_quantity" }, false],
    [{ order: "-variants.inventory_items.id" }, false],
    [{ order: { inventory_quantity: "ASC" } }, false],
    [{ order: ["title"] }, false],
    [{ variants: { inventory: { stocked_quantity: { $gt: "5" } } } }, false],
    [{ $and: [{ "variants.inventory_quantity": "5" }] }, false],
    [{ order: "-created_at", q: "inventory", fields: "+variants.inventory_quantity" }, true],
    [{}, true],
  ])("sorting and filtering %j: goes on %s", (query, goesOn) => {
    const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
    const next = jest.fn();
    customerFacingAnswers({ query } as never, res as never, next);
    expect(next).toHaveBeenCalledTimes(goesOn ? 1 : 0);
    expect(res.status.mock.calls).toEqual(goesOn ? [] : [[400]]);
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
