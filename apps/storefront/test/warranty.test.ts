import { describe, expect, it } from "vitest";
import {
  addMonths,
  daysUntil,
  deliveredAt,
  dhakaDay,
  monthsUntil,
  sortRows,
  warrantyEnd,
  warrantyRows,
  warrantyState,
  type WarrantyRow,
} from "../src/lib/warranty.ts";

// "My products under warranty" (issue 925): cover runs from the delivery day in Dhaka.

const withWarranty = (months: unknown) => ({
  variant: { product: { metadata: { warranty: months } } },
});

describe("dhakaDay", () => {
  it("uses the Dhaka calendar day (UTC+6)", () => {
    expect(dhakaDay("2026-12-20T17:59:00Z")).toBe("2026-12-20");
    expect(dhakaDay("2026-12-20T18:00:00Z")).toBe("2026-12-21");
  });
});

describe("addMonths / warrantyEnd", () => {
  it("adds calendar months", () => {
    expect(addMonths("2026-12-03", 24)).toBe("2028-12-03");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
  });
  it("a day the month lacks becomes its last day, leap years included", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2027-01-31", 13)).toBe("2028-02-29");
  });
  it("counts from the Dhaka delivery day", () => {
    // 23:30 on 31 Dec in Dhaka is still 31 Dec there.
    expect(warrantyEnd("2026-12-31T17:30:00Z", 12)).toBe("2027-12-31");
    expect(warrantyEnd("2026-12-31T18:30:00Z", 12)).toBe("2028-01-01");
  });
});

describe("daysUntil / monthsUntil / warrantyState", () => {
  const now = new Date("2026-12-21T06:00:00Z");
  it("days: 0 on the last day, negative after", () => {
    expect(daysUntil("2027-01-08", now)).toBe(18);
    expect(daysUntil("2026-12-21", now)).toBe(0);
    expect(daysUntil("2026-12-20", now)).toBe(-1);
  });
  it("months: whole calendar months left", () => {
    expect(monthsUntil("2028-12-21", now)).toBe(24);
    expect(monthsUntil("2028-12-20", now)).toBe(23);
    expect(monthsUntil("2027-01-08", now)).toBe(0);
  });
  it("state: active, soon under 60 days, expired after the last day", () => {
    expect(warrantyState("2028-12-21", now)).toEqual({ kind: "active", months: 24 });
    expect(warrantyState("2027-02-19", now)).toEqual({ kind: "active", months: 1 });
    expect(warrantyState("2027-02-18", now)).toEqual({ kind: "soon", days: 59 });
    expect(warrantyState("2026-12-21", now)).toEqual({ kind: "soon", days: 0 });
    expect(warrantyState("2026-12-20", now)).toEqual({ kind: "expired" });
  });
});

describe("deliveredAt", () => {
  it("is null with no delivery yet", () => {
    expect(deliveredAt(undefined)).toBeNull();
    expect(deliveredAt([])).toBeNull();
    expect(deliveredAt([{ delivered_at: null }])).toBeNull();
  });
  it("skips cancelled fulfilments and takes the earliest delivery", () => {
    expect(
      deliveredAt([
        { delivered_at: "2026-12-10T05:00:00Z" },
        { delivered_at: "2026-12-01T05:00:00Z", canceled_at: "2026-12-02T00:00:00Z" },
        { delivered_at: "2026-12-05T05:00:00Z" },
      ]),
    ).toBe("2026-12-05T05:00:00.000Z");
  });
});

describe("warrantyRows", () => {
  const delivered = [{ delivered_at: "2026-12-03T08:00:00Z" }];
  const order = {
    id: "order_1",
    display_id: 1042,
    fulfillments: delivered,
    items: [
      {
        id: "i1",
        product_title: "Camera",
        product_handle: "camera",
        quantity: 2,
        ...withWarranty(24),
      },
      { id: "i2", product_title: "Cable", ...withWarranty(undefined) },
      { id: "i3", title: "Disk", ...withWarranty(12), detail: { delivered_quantity: 0 } },
      { id: "i4", title: "Recorder", ...withWarranty(12), detail: { delivered_quantity: 1 } },
    ],
  };
  it("lists delivered products with a warranty only", () => {
    expect(warrantyRows(order)).toEqual([
      {
        id: "i1",
        title: "Camera",
        handle: "camera",
        orderId: "order_1",
        displayId: 1042,
        quantity: 2,
        months: 24,
        deliveredAt: "2026-12-03T08:00:00.000Z",
        end: "2028-12-03",
      },
      expect.objectContaining({ id: "i4", title: "Recorder", handle: null, end: "2027-12-03" }),
    ]);
  });
  it("lists nothing while the order has no delivery date", () => {
    expect(warrantyRows({ ...order, fulfillments: [{ delivered_at: null }] })).toEqual([]);
    expect(warrantyRows({ ...order, fulfillments: undefined })).toEqual([]);
  });
});

describe("sortRows", () => {
  const row = (id: string, end: string) => ({ id, end }) as WarrantyRow;
  it("covered first by the soonest end, then expired by the latest end", () => {
    const now = new Date("2026-12-21T06:00:00Z");
    const sorted = sortRows(
      [
        row("old", "2025-01-01"),
        row("long", "2029-12-01"),
        row("recent", "2026-12-01"),
        row("soon", "2027-01-08"),
        row("today", "2026-12-21"),
      ],
      now,
    );
    expect(sorted.map((r) => r.id)).toEqual(["today", "soon", "long", "recent", "old"]);
  });
});
