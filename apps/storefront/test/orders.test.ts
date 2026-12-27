import { describe, expect, it } from "vitest";
import {
  etaDate,
  formatDateTime,
  formatOrderDate,
  buyAgainLines,
  listAction,
  orderDiscount,
  orderPay,
  orderStatus,
  pageOrders,
  parseLookup,
  parseOrderNumber,
  parseQuery,
  parseTab,
  progressOf,
  lineWarrantyMonths,
  timeline,
  trackingStatus,
  type OrderRow,
  type Shipment,
  type Tracking,
} from "../src/lib/orders.ts";

// Account order rules (#221, #238): the status a customer sees, tabs, search, pages, timeline.

describe("orderStatus", () => {
  it("follows the tracking route's order of checks", () => {
    expect(orderStatus({ status: "canceled", fulfillment_status: "delivered" })).toBe("cancelled");
    expect(orderStatus({ status: "pending", fulfillment_status: "delivered" })).toBe("delivered");
    expect(orderStatus({ fulfillment_status: "partially_delivered" })).toBe("delivered");
    expect(orderStatus({ fulfillment_status: "shipped" })).toBe("shipped");
    expect(orderStatus({ fulfillment_status: "partially_shipped" })).toBe("shipped");
    expect(
      orderStatus({ fulfillment_status: "not_fulfilled", metadata: { pickup_ready: { at: "x" } } }),
    ).toBe("ready_for_pickup");
    // Packed but not handed over yet is still "processing" for the customer.
    expect(orderStatus({ status: "pending", fulfillment_status: "fulfilled" })).toBe("processing");
    expect(orderStatus({})).toBe("processing");
  });

  it("a cancelled parcel is not a cancelled order (issue 2086)", () => {
    // Medusa says `canceled` when staff cancelled every parcel to pack the order again.
    expect(orderStatus({ status: "pending", fulfillment_status: "canceled" })).toBe("processing");
    expect(orderStatus({ status: "canceled", fulfillment_status: "canceled" })).toBe("cancelled");
  });
});

const row = (displayId: number, status: OrderRow["status"], title = "IP Camera"): OrderRow => ({
  id: `order_${displayId}`,
  displayId,
  placedAt: "2026-12-01T00:00:00.000Z",
  status,
  total: 1000,
  itemCount: 1,
  titles: [title],
  lines: [],
  pay: "cod",
});

describe("pageOrders", () => {
  const all = [
    ...Array.from({ length: 11 }, (_, i) => row(1001 + i, "processing")),
    row(1012, "ready_for_pickup"),
    row(1013, "shipped", "Dahua NVR 8 channel"),
    row(1014, "delivered"),
    row(2013, "cancelled"),
  ];

  it("counts every tab over all orders; ready for pickup counts as processing", () => {
    const { counts } = pageOrders(all, { tab: "shipped", q: "nvr", page: 1 });
    expect(counts).toEqual({ all: 15, processing: 12, shipped: 1, delivered: 1, cancelled: 1 });
  });

  it("filters by tab and pages by 10", () => {
    const p1 = pageOrders(all, { tab: "processing", q: "", page: 1 });
    expect([p1.rows.length, p1.totalPages, p1.matches]).toEqual([10, 2, 12]);
    const p2 = pageOrders(all, { tab: "processing", q: "", page: 2 });
    expect(p2.rows.map((r) => r.displayId)).toEqual([1011, 1012]);
  });

  it("finds an order number typed in Bangla digits (issue 2113)", () => {
    const found = pageOrders(all, { tab: "all", q: "১০১৩", page: 1 });
    expect(found.rows.map((r) => r.displayId)).toEqual([1013]);
  });

  it("clamps a page that does not exist", () => {
    expect(pageOrders(all, { tab: "all", q: "", page: 99 }).page).toBe(2);
    expect(pageOrders(all, { tab: "all", q: "", page: Number.NaN }).page).toBe(1);
    expect(pageOrders(all, { tab: "all", q: "", page: -3 }).page).toBe(1);
    expect(pageOrders([], { tab: "all", q: "", page: 1 })).toMatchObject({
      rows: [],
      page: 1,
      totalPages: 1,
    });
  });

  it("searches the order number and product names, inside the tab", () => {
    const find = (q: string, tab: "all" | "cancelled" = "all") =>
      pageOrders(all, { tab, q, page: 1 }).rows.map((r) => r.displayId);
    expect(find("1013")).toEqual([1013]);
    expect(find("013")).toEqual([1013, 2013]);
    expect(find("013", "cancelled")).toEqual([2013]);
    expect(find("dahua nvr")).toEqual([1013]);
    expect(find("zzz")).toEqual([]);
  });
});

describe("query parsing", () => {
  it("accepts only known tabs", () => {
    expect(parseTab("shipped")).toBe("shipped");
    expect(parseTab("returns")).toBe("all");
    expect(parseTab(undefined)).toBe("all");
    expect(parseTab(["shipped"])).toBe("all");
  });

  it("trims the search and drops the # of an order number", () => {
    expect(parseQuery(`  ${"#"}1042 `)).toBe("1042");
    expect(parseQuery(undefined)).toBe("");
    expect(parseQuery("x".repeat(100))).toHaveLength(60);
  });
});

const shipment = (s: Partial<Shipment>): Shipment => ({
  courier: "Pathao",
  tracking_number: "PX1",
  tracking_url: null,
  shipped_at: null,
  delivered_at: null,
  ...s,
});
const tracking = (t: Partial<Tracking>): Tracking => ({
  id: "order_1",
  display_id: 1001,
  status: "placed",
  fulfilment: "delivery",
  delivered_at: null,
  shipments: [],
  ...t,
});
const PLACED = "2026-12-01T10:00:00.000Z";

describe("timeline", () => {
  it("delivery: placed, handed to the courier, delivered", () => {
    expect(timeline(tracking({}), PLACED, null)).toEqual([
      { key: "placed", at: PLACED, done: true },
      { key: "sent", at: null, done: false },
      { key: "delivered", at: null, done: false },
    ]);
    const two = tracking({
      status: "delivered",
      delivered_at: "2026-12-04T00:00:00.000Z",
      shipments: [
        shipment({ shipped_at: "2026-12-03T00:00:00.000Z" }),
        shipment({
          shipped_at: "2026-12-02T00:00:00.000Z",
          delivered_at: "2026-12-04T00:00:00.000Z",
        }),
      ],
    });
    // First hand-over and last delivery when an order ships in parts.
    expect(timeline(two, PLACED, null).slice(1)).toEqual([
      { key: "shipped", at: "2026-12-02T00:00:00.000Z", done: true },
      { key: "delivered", at: "2026-12-04T00:00:00.000Z", done: true },
    ]);
  });

  it("delivered without a parcel on record: sent is done too, never 'not yet' above 'delivered'", () => {
    const done = tracking({ status: "delivered", delivered_at: "2026-12-04T00:00:00.000Z" });
    expect(timeline(done, PLACED, null).slice(1)).toEqual([
      { key: "sent", at: null, done: true },
      { key: "delivered", at: "2026-12-04T00:00:00.000Z", done: true },
    ]);
  });

  it("own delivery only: sent, not handed to a courier", () => {
    const own = shipment({ courier: "Own delivery", own_delivery: true });
    const key = (shipments: Shipment[]) => timeline(tracking({ shipments }), PLACED, null)[1]!.key;
    expect(key([own])).toBe("sent");
    expect(key([own, shipment({})])).toBe("shipped");
  });

  it("pickup: placed, ready, collected", () => {
    const ready = tracking({ fulfilment: "pickup", status: "ready_for_pickup" });
    expect(timeline(ready, PLACED, "2026-12-02T04:00:00.000Z").slice(1)).toEqual([
      { key: "ready", at: "2026-12-02T04:00:00.000Z", done: true },
      { key: "collected", at: null, done: false },
    ]);
    expect(timeline(tracking({ fulfilment: "pickup" }), PLACED, null).map((s) => s.done)).toEqual([
      true,
      false,
      false,
    ]);
    // Picked up: there is no shipment, the time is the order's delivered_at.
    const collected = tracking({
      fulfilment: "pickup",
      status: "delivered",
      delivered_at: "2026-12-03T05:00:00.000Z",
    });
    expect(timeline(collected, PLACED, "2026-12-02T04:00:00.000Z").slice(1)).toEqual([
      { key: "ready", at: "2026-12-02T04:00:00.000Z", done: true },
      { key: "collected", at: "2026-12-03T05:00:00.000Z", done: true },
    ]);
  });

  it("maps the tracking status to the customer's status", () => {
    expect(trackingStatus({ status: "placed" })).toBe("processing");
    expect(trackingStatus({ status: "canceled" })).toBe("cancelled");
    expect(trackingStatus({ status: "ready_for_pickup" })).toBe("ready_for_pickup");
  });
});

describe("delivery milestones (issue 789)", () => {
  const PACKED = "2026-12-02T04:00:00.000Z";
  const OUT = "2026-12-03T03:00:00.000Z";

  it("an order without milestones gets exactly the steps it always had", () => {
    for (const t of [
      tracking({}),
      tracking({ packed_at: null, out_for_delivery_at: null, eta: null }),
      tracking({ shipments: [shipment({ shipped_at: OUT })], status: "shipped" }),
    ]) {
      expect(timeline(t, PLACED, null).map((s) => s.key)).toEqual([
        "placed",
        t.shipments.length ? "shipped" : "sent",
        "delivered",
      ]);
      expect(etaDate(t, "en")).toBeNull();
    }
  });

  it("packed and out for delivery appear once set, in order, with their times", () => {
    expect(timeline(tracking({ status: "packed", packed_at: PACKED }), PLACED, null)).toEqual([
      { key: "placed", at: PLACED, done: true },
      { key: "packed", at: PACKED, done: true },
      { key: "sent", at: null, done: false },
      { key: "delivered", at: null, done: false },
    ]);
    const out = tracking({
      status: "out_for_delivery",
      packed_at: PACKED,
      out_for_delivery_at: OUT,
      shipments: [shipment({ shipped_at: "2026-12-02T09:00:00.000Z" })],
    });
    expect(timeline(out, PLACED, null).map((s) => [s.key, s.done])).toEqual([
      ["placed", true],
      ["packed", true],
      ["shipped", true],
      ["out_for_delivery", true],
      ["delivered", false],
    ]);
    // A pickup keeps its own steps.
    expect(
      timeline(tracking({ fulfilment: "pickup", packed_at: PACKED }), PLACED, null).map(
        (s) => s.key,
      ),
    ).toEqual(["placed", "ready", "collected"]);
  });

  it("status: packed is still processing, out for delivery is shipped", () => {
    expect(trackingStatus({ status: "packed" })).toBe("processing");
    expect(trackingStatus({ status: "out_for_delivery" })).toBe("shipped");
  });

  it("the ETA in the page language with Latin digits; none once delivered, cancelled or a pickup", () => {
    const t = tracking({ status: "packed", eta: "2026-12-24" });
    expect(etaDate(t, "en")).toBe("December 24, 2026");
    const bn = etaDate(t, "bn")!;
    expect(bn).toContain("24");
    expect(bn).toContain("ডিসেম্বর");
    expect(bn).not.toMatch(/[০-৯]/);
    for (const over of [
      { status: "delivered" as const },
      { status: "canceled" as const },
      { fulfilment: "pickup" as const },
      { eta: "24/12/2026" },
    ]) {
      expect(etaDate({ ...t, ...over }, "en")).toBeNull();
    }
  });
});

describe("orderDiscount (issue 917)", () => {
  it("reads the discount and the typed code; an automatic promotion has no code to show", () => {
    expect(
      orderDiscount({
        item_discount_total: 320,
        promotions: [
          { code: "AUTO5", is_automatic: true },
          { code: "SAVE10", is_automatic: false },
        ],
      }),
    ).toEqual({ discount: 320, coupon: "SAVE10" });
    expect(
      orderDiscount({
        item_discount_total: 50,
        promotions: [{ code: "AUTO5", is_automatic: true }],
      }),
    ).toEqual({ discount: 50 });
  });

  it("no promotion, or fields the backend did not send: nothing taken off", () => {
    expect(orderDiscount({ item_discount_total: 0, promotions: [] })).toEqual({ discount: 0 });
    expect(orderDiscount({})).toEqual({ discount: 0 });
  });
});

describe("lineWarrantyMonths", () => {
  it("uses product metadata months and ignores a missing or empty warranty", () => {
    expect(lineWarrantyMonths({ variant: { product: { metadata: { warranty: 12 } } } })).toBe(12);
    expect(lineWarrantyMonths({ variant: { product: { metadata: { warranty: 0 } } } })).toBeNull();
    expect(
      lineWarrantyMonths({ variant: { product: { metadata: { warranty: "12" } } } }),
    ).toBeNull();
    expect(lineWarrantyMonths({ variant: { product: { metadata: {} } } })).toBeNull();
    expect(lineWarrantyMonths({})).toBeNull();
  });
});

describe("display helpers", () => {
  it("fills the dashboard bar by status", () => {
    expect(
      ["processing", "shipped", "ready_for_pickup", "delivered"].map((s) =>
        progressOf(s as OrderRow["status"]),
      ),
    ).toEqual([2, 4, 4, 5]);
  });

  it("formats the list date as day, short month, year", () => {
    expect(formatOrderDate("2026-12-01T00:00:00.000Z", "en")).toBe("1 Dec 2026");
    const bn = formatOrderDate("2026-12-01T00:00:00.000Z", "bn");
    expect(bn).toMatch(/^1 /);
    expect(bn).not.toMatch(/[০-৯]/);
  });

  it("Buy again keeps only the order's own variant ids and clamps quantities", () => {
    expect(
      buyAgainLines(
        ["variant_2", "bad id!", "variant_6", 7, "variant_9"],
        ["2", "1", "5000", "1", "abc"],
      ),
    ).toEqual([
      { variant_id: "variant_2", quantity: 2 },
      { variant_id: "variant_6", quantity: 999 },
      { variant_id: "variant_9", quantity: 1 },
    ]);
    expect(buyAgainLines(["variant_2"], [])).toEqual([{ variant_id: "variant_2", quantity: 1 }]);
    expect(buyAgainLines(["variant_2"], ["0"])).toEqual([{ variant_id: "variant_2", quantity: 1 }]);
    expect(buyAgainLines([], [])).toEqual([]);
  });

  it("picks Track, Invoice or Buy again from the status", () => {
    expect(listAction("shipped")).toBe("track");
    expect(listAction("delivered")).toBe("again");
    expect(listAction("processing")).toBe("invoice");
    expect(listAction("cancelled")).toBeNull();
    expect(listAction("ready_for_pickup")).toBe("invoice");
  });

  it("reads cod, showroom and online from the payment provider", () => {
    expect(
      orderPay({
        payment_collections: [{ payment_sessions: [{ provider_id: "pp_system_default" }] }],
      }),
    ).toBe("cod");
    expect(
      orderPay({
        payment_collections: [{ payment_sessions: [{ provider_id: "pp_showroom_default" }] }],
      }),
    ).toBe("showroom");
    expect(
      orderPay({ payment_collections: [{ payments: [{ provider_id: "pp_sslcommerz_default" }] }] }),
    ).toBe("online");
    expect(orderPay({})).toBeNull();
  });

  it("formats times in Dhaka with Latin digits on both locales", () => {
    expect(formatDateTime("2026-12-02T09:05:00.000Z", "en")).toMatch(/^Dec 2, 3:05\sPM$/i);
    const bn = formatDateTime("2026-12-02T09:05:00.000Z", "bn");
    expect(bn).toMatch(/ডিসে/);
    expect(bn).toMatch(/3:05/);
    expect(bn).not.toMatch(/[০-৯]/);
  });
});

// #710
describe("guest order lookup form", () => {
  /** Shoppers may type the number as on the confirmation, with a leading hash. */
  const hash = (n: string) => `${String.fromCharCode(35)}${n}`;
  const form = (display_id: string, phone: string) => {
    const f = new FormData();
    f.set("display_id", display_id);
    f.set("phone", phone);
    return f;
  };

  it("reads the order number as digits, with # and Bangla digits accepted", () => {
    expect(parseOrderNumber(` ${hash("1024")} `)).toBe("1024");
    expect(parseOrderNumber("০০১২")).toBe("12");
    for (const bad of ["", "0", "12a", "1 2", "-5", "1.5", "1234567890"]) {
      expect(parseOrderNumber(bad), bad).toBeNull();
    }
  });

  it("normalises both fields for the backend", () => {
    expect(parseLookup(form(hash("1024"), "+880 1712-345678"))).toEqual({
      ok: true,
      value: { display_id: "1024", phone: "01712345678" },
    });
  });

  it("reports each field on its own", () => {
    expect(parseLookup(form("", ""))).toEqual({
      ok: false,
      errors: { display_id: "required", phone: "required" },
    });
    expect(parseLookup(form("abc", "12345"))).toEqual({
      ok: false,
      errors: { display_id: "invalid", phone: "invalid" },
    });
    expect(parseLookup(form("1024", "0171"))).toEqual({ ok: false, errors: { phone: "invalid" } });
  });

  // Issue 1619: by the courier's tracking number, when the form's switch says so.
  const byTracking = (tracking_number: string, phone: string) => {
    const f = form("1024", phone);
    f.set("by", "tracking");
    f.set("tracking_number", tracking_number);
    return f;
  };

  it("by tracking number: sent as typed, trimmed, 6 to 64 characters; the order field is ignored", () => {
    expect(parseLookup(byTracking("  DT010126TESTAB ", "+880 1712-345678"))).toEqual({
      ok: true,
      value: { tracking_number: "DT010126TESTAB", phone: "01712345678" },
    });
    expect(parseLookup(byTracking("x".repeat(64), "01712345678")).ok).toBe(true);
    expect(parseLookup(byTracking("", ""))).toEqual({
      ok: false,
      errors: { tracking_number: "required", phone: "required" },
    });
    for (const short of ["-", "NA", "PA123", "x".repeat(65)]) {
      expect(parseLookup(byTracking(short, "01712345678")), short).toEqual({
        ok: false,
        errors: { tracking_number: "invalid" },
      });
    }
  });
});
