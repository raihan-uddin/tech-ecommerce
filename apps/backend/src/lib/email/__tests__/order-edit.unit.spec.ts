import type { OrderRow } from "../../courier-api/booking";
import { COD_PROVIDER } from "../../seed-store";
import { lineChanges, lineTitle, stillToPay, type VersionLine } from "../order-edit";

const line = (item_id: string, quantity: number, unit_price: number | null = 100, metadata = {}) =>
  ({
    item_id,
    version: 1,
    quantity,
    unit_price,
    item: { title: item_id, unit_price: 100, metadata },
  }) as VersionLine;

describe("lineChanges (issue 2089)", () => {
  it("names added, removed, more, fewer and repriced lines, and nothing else", () => {
    const before = [line("same", 1, null), line("more", 1), line("gone", 2), line("cheaper", 1)];
    const after = [line("same", 1), line("more", 3), line("cheaper", 1, 90), line("new", 1)];
    expect(lineChanges(before, after)).toEqual([
      { title: "more", quantity: { before: 1, after: 3 } },
      { title: "gone", quantity: { before: 2, after: null } },
      { title: "cheaper", quantity: { before: 1, after: 1 }, price: { before: 100, after: 90 } },
      { title: "new", quantity: { before: null, after: 1 } },
    ]);
  });

  it("leaves the payment fee out: it is not a product", () => {
    const fee = { payment_fee: { code: "sslcommerz", percent: 2 } };
    expect(lineChanges([line("fee", 1, 10, fee)], [line("fee", 1, 20, fee)])).toEqual([]);
  });
});

describe("lineTitle (issue 2141)", () => {
  it("leaves out the name Medusa gives the only variant of a product", () => {
    const line = (variant_title: string | null) =>
      lineTitle({ title: "Line", product_title: "IP camera", variant_title });
    expect(line("Default variant")).toBe("IP camera");
    expect(line("Default")).toBe("IP camera");
    expect(line(null)).toBe("IP camera");
    expect(line("4 MP")).toBe("IP camera · 4 MP");
  });
});

describe("stillToPay", () => {
  const order = (owed: unknown, payment: object = {}, rest: object = {}) =>
    ({
      summary: { pending_difference: owed },
      items: [{ quantity: 1, requires_shipping: true }],
      fulfillments: [],
      payment_collections: [
        { payments: [{ provider_id: COD_PROVIDER, amount: 500, captures: [], ...payment }] },
      ],
      ...rest,
    }) as unknown as OrderRow;
  const online = { provider_id: "pp_sslcommerz", captured_at: "2026-12-24" };

  it("cash on delivery: what is owed, when the open payment says the same", () => {
    expect(stillToPay(order(500))).toBe(500);
    expect(stillToPay(order(800))).toBeNull();
    expect(stillToPay(order(undefined))).toBeNull();
  });

  it("a delivered parcel whose cash is not recorded: not certain", () => {
    const fulfillments = [
      { id: "f1", delivered_at: "2026-12-24", shipped_at: "2026-12-24", requires_shipping: true },
    ];
    expect(stillToPay(order(500, {}, { fulfillments }))).toBeNull();
  });

  it("paid online: the balance; not after a refund, which the balance does not show", () => {
    expect(stillToPay(order(300, online))).toBe(300);
    expect(stillToPay(order(-200, online))).toBe(-200);
    expect(stillToPay(order(0, { ...online, refunds: [{ amount: 100 }] }))).toBeNull();
  });
});
