import { describe, expect, it } from "vitest";
import {
  change,
  daysIn,
  parseRange,
  periodOf,
  periodRange,
  reportCsv,
  reportPath,
  type SalesReport,
} from "../src/lib/insights.ts";

// 20:00 UTC on 31 Dec is 1 Jan in Dhaka.
const NOW = new Date("2026-12-31T20:00:00Z");

describe("Insights period (issue 452)", () => {
  it("counts back from today in Dhaka, today included", () => {
    expect(periodRange("7", NOW)).toEqual({ from: "2026-12-26", to: "2027-01-01" });
    expect(periodRange("30", NOW)).toEqual({ from: "2026-12-03", to: "2027-01-01" });
    expect(periodRange("month", NOW)).toEqual({ from: "2027-01-01", to: "2027-01-01" });
    expect(periodRange("last_month", NOW)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(daysIn(periodRange("365", NOW))).toBe(365);
  });

  it("names the period of a date pair, or custom", () => {
    expect(periodOf({ from: "2026-12-26", to: "2027-01-01" }, NOW)).toBe("7");
    expect(periodOf({ from: "2026-12-01", to: "2026-12-31" }, NOW)).toBe("last_month");
    expect(periodOf({ from: "2026-12-02", to: "2026-12-31" }, NOW)).toBe("custom");
  });

  it("reads dates from the address only as a valid pair", () => {
    const read = (qs: string) => parseRange(new URLSearchParams(qs));
    expect(read("from=2026-12-01&to=2026-12-31")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(read("from=2026-12-31&to=2026-12-01")).toBeNull();
    expect(read("from=yesterday&to=2026-12-01")).toBeNull();
    expect(read("")).toBeNull();
    expect(reportPath(null)).toBe("/admin/insights/sales");
    expect(reportPath({ from: "2026-12-01", to: "2026-12-31" })).toBe(
      "/admin/insights/sales?from=2026-12-01&to=2026-12-31",
    );
  });

  it("says the change in whole percent, or nothing when there was nothing before", () => {
    expect(change(150, 100)).toBe(50);
    expect(change(50, 100)).toBe(-50);
    expect(change(100, 100)).toBe(0);
    expect(change(100, 0)).toBeNull();
  });
});

describe("Insights CSV (issue 452)", () => {
  const report: SalesReport = {
    from: "2026-12-01",
    to: "2026-12-31",
    previous: { from: "2026-10-31", to: "2026-11-30" },
    current: { orders: 2, revenue: 3500.5, average: 1750.25 },
    before: { orders: 0, revenue: 0, average: 0 },
    by_status: { new: 1, paid: 1, packed: 0, shipped: 0, delivered: 0, returns: 0, cancelled: 1 },
    top_products: [
      { id: "prod_1", name: "=HYPERLINK(1)", units: 2, revenue: 3000 },
      { id: "prod_2", name: null, units: 1, revenue: 500.5 },
    ],
    top_brands: [{ id: null, name: null, units: 3, revenue: 3500.5 }],
  };
  const labels = {
    section: "Figure",
    period: "This period",
    before: "Period before",
    from: "From",
    to: "To",
    orders: "Orders",
    revenue: "Revenue",
    average: "Average order",
    status: "Orders by status",
    statuses: {
      new: "New",
      paid: "Paid",
      packed: "Packed",
      shipped: "Shipped",
      delivered: "Delivered",
      returns: "Returns",
      cancelled: "Cancelled",
    },
    products: "Top products",
    brands: "Top brands",
    units: "Units",
    noBrand: "No brand",
    noName: "A product without a name",
  };

  it("writes what is shown, with a formula-like name made harmless", () => {
    const lines = reportCsv(report, labels).split("\r\n");
    expect(lines.slice(0, 6)).toEqual([
      "Figure,This period,Period before",
      "From,2026-12-01,2026-10-31",
      "To,2026-12-31,2026-11-30",
      "Orders,2,0",
      "Revenue,3500.5,0",
      "Average order,1750.25,0",
    ]);
    expect(lines).toContain("Cancelled,1");
    expect(lines).toContain("'=HYPERLINK(1),2,3000");
    expect(lines).toContain("A product without a name,1,500.5");
    expect(lines).toContain("No brand,3,3500.5");
  });
});
