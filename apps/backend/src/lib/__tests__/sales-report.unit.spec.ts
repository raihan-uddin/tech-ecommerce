import {
  productLines,
  reportRange,
  statusCounts,
  topBrands,
  topProducts,
  totalsOf,
  type ReportOrder,
} from "../sales-report";

const line = (product_id: string, title: string, quantity: number, total: number) => ({
  product_id,
  product_title: title,
  quantity,
  total,
});

const ORDERS: ReportOrder[] = [
  { status: "pending", total: 1000, items: [line("p1", "Dome", 2, 900)] },
  {
    status: "pending",
    payment_status: "captured",
    total: 2500.5,
    items: [
      line("p2", "NVR", 1, 2000),
      line("p1", "Dome", 1, 450),
      // The online-payment fee line is no product.
      { title: "Fee", quantity: 1, total: 50.5, metadata: { payment_fee: { percent: 2 } } },
    ],
  },
  { status: "canceled", total: 9999, items: [line("p3", "Gone", 5, 9999)] },
  {
    status: "pending",
    fulfillment_status: "delivered",
    total: 300,
    returns: [{ id: "ret_1", status: "requested" }],
    items: [line("p4", "Cable", 3, 300)],
  },
];

describe("sales report (issue 452)", () => {
  it("counts orders and revenue without cancelled ones; average is revenue per order", () => {
    expect(totalsOf(ORDERS)).toEqual({ orders: 3, revenue: 3800.5, average: 1266.83 });
    expect(totalsOf([])).toEqual({ orders: 0, revenue: 0, average: 0 });
  });

  it("counts every placed order by its store status", () => {
    expect(statusCounts(ORDERS)).toEqual({
      new: 1,
      paid: 1,
      packed: 0,
      shipped: 0,
      delivered: 0,
      cancelled: 1,
      returns: 1,
    });
  });

  it("ranks products and brands by revenue, leaving out cancelled orders and the fee line", () => {
    const lines = productLines(ORDERS);
    expect(topProducts(lines)).toEqual([
      { id: "p2", name: "NVR", units: 1, revenue: 2000 },
      { id: "p1", name: "Dome", units: 3, revenue: 1350 },
      { id: "p4", name: "Cable", units: 3, revenue: 300 },
    ]);
    const brands = new Map([
      ["p1", { id: "b1", name: "Acme" }],
      ["p2", { id: "b1", name: "Acme" }],
    ]);
    expect(topBrands(lines, brands)).toEqual([
      { id: "b1", name: "Acme", units: 4, revenue: 3350 },
      { id: null, name: null, units: 3, revenue: 300 },
    ]);
  });

  it("the period before has as many days; the default is the last 30 Dhaka days", () => {
    expect(reportRange({ from: "2026-12-01", to: "2026-12-31" })).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
      previous: { from: "2026-10-31", to: "2026-11-30" },
    });
    // 20:00 UTC on 31 Dec is already 1 Jan in Dhaka.
    expect(reportRange({}, new Date("2026-12-31T20:00:00Z"))).toEqual({
      from: "2026-12-03",
      to: "2027-01-01",
      previous: { from: "2026-11-03", to: "2026-12-02" },
    });
  });

  it("refuses a bad day, a reversed period and one longer than 366 days", () => {
    expect(() => reportRange({ from: "1 Dec", to: "2026-12-31" })).toThrow(/days like/);
    expect(() => reportRange({ from: "2026-12-31", to: "2026-12-01" })).toThrow(/after/);
    expect(() => reportRange({ from: "2025-01-01", to: "2026-12-31" })).toThrow(/366/);
  });
});
