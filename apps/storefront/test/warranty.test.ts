import { describe, expect, it, vi } from "vitest";
import {
  addMonths,
  daysUntil,
  deliveredAt,
  dhakaDay,
  idChunks,
  monthsByProduct,
  monthsUntil,
  productIds,
  rowsOf,
  sortRows,
  warrantyEnd,
  warrantyRows,
  warrantyState,
  type WarrantyRow,
} from "../src/lib/warranty.ts";

// "My products under warranty" (issue 925): cover runs from the delivery day in Dhaka.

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

describe("monthsByProduct / productIds", () => {
  it("keeps products with warranty months only (the catalogue's rule)", () => {
    const months = monthsByProduct([
      { id: "p1", metadata: { warranty: 24 } },
      { id: "p2", metadata: { warranty: "12" } },
      { id: "p3", metadata: {} },
      { id: "p4" },
    ]);
    expect([...months]).toEqual([["p1", 24]]);
  });
  it("lists each product once", () => {
    expect(
      productIds([
        { id: "o1", items: [{ id: "a", product_id: "p1" }, { id: "b" }] },
        {
          id: "o2",
          items: [
            { id: "c", product_id: "p1" },
            { id: "d", product_id: "p2" },
          ],
        },
      ]),
    ).toEqual(["p1", "p2"]);
  });
});

describe("idChunks", () => {
  it("250 ids become 3 reads of at most 100, sorted, the same for any input order", () => {
    const ids = Array.from({ length: 250 }, (_, i) => `prod_${String(i).padStart(3, "0")}`);
    const chunks = idChunks([...ids].reverse());
    expect(chunks.map((c) => c.length)).toEqual([100, 100, 50]);
    expect(chunks.flat()).toEqual(ids);
    expect(idChunks(ids)).toEqual(chunks);
  });
  it("no ids, no reads", () => {
    expect(idChunks([])).toEqual([]);
  });
});

describe("warrantyRows", () => {
  const months = new Map([
    ["camera", 24],
    ["disk", 12],
    ["recorder", 12],
    ["cable", 12],
  ]);
  const order = {
    id: "order_1",
    display_id: 1042,
    fulfillments: [{ delivered_at: "2026-12-03T08:00:00Z" }],
    items: [
      {
        id: "i1",
        product_id: "camera",
        product_title: "Camera",
        product_handle: "camera",
        quantity: 3,
        detail: { delivered_quantity: 2 },
      },
      { id: "i2", product_id: "adapter", product_title: "Adapter", quantity: 1 },
      { id: "i3", product_id: "disk", title: "Disk", detail: { delivered_quantity: 0 } },
      { id: "i4", product_id: "recorder", title: "Recorder", quantity: 1 },
      {
        id: "i5",
        product_id: "cable",
        title: "Cable",
        quantity: 30,
        detail: { delivered_quantity: 30 },
        sale_unit: { sold_by: "metre" },
      },
    ],
  };
  it("lists delivered products with a warranty, with the pieces delivered", () => {
    expect(warrantyRows(order, months)).toEqual([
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
      expect.objectContaining({ id: "i4", title: "Recorder", handle: null, quantity: 1 }),
      // A length is not a count of pieces.
      expect.objectContaining({ id: "i5", quantity: 1, end: "2027-12-03" }),
    ]);
  });
  it("lists nothing while the order has no delivery date", () => {
    expect(warrantyRows({ ...order, fulfillments: [{ delivered_at: null }] }, months)).toEqual([]);
    expect(warrantyRows({ ...order, fulfillments: undefined }, months)).toEqual([]);
  });
  it("one order that cannot be read drops only its own rows (logged)", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { ...order, id: "order_bad", fulfillments: [{ delivered_at: "not a date" }] };
    const rows = rowsOf([broken, order], months);
    expect(rows.map((r) => r.orderId)).toEqual(["order_1", "order_1", "order_1"]);
    expect(log).toHaveBeenCalledWith("warranty: order order_bad skipped", expect.any(RangeError));
    log.mockRestore();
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
