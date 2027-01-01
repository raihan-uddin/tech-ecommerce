import { describe, expect, it } from "vitest";
import {
  DEFAULTS,
  actionText,
  addressLines,
  amountRows,
  courierLabel,
  dayQueuePath,
  ageText,
  courierCell,
  detailPath,
  historyPath,
  isFiltered,
  itemsLine,
  notesOf,
  pageCount,
  parseParams,
  queuePath,
  searchPath,
  toSearch,
  codCallBody,
  codCallPath,
  notesPath,
  staffNoteBody,
  writeFailure,
} from "../src/lib/orders.ts";

const ORDER = "order_01JG3Z8Q4W5E6R7T8Y9W0V1000";

describe("orders URL state", () => {
  it("reads known values and drops everything else, the search text too", () => {
    const p = parseParams(
      new URLSearchParams(
        `tab=packed&payment=cod&delivery=pickup&courier=Pathao&cod_call=no_answer&q=%231042&page=3&order=${ORDER}`,
      ),
    );
    expect(p).toEqual({
      tab: "packed",
      payment: "cod",
      delivery: "pickup",
      courier: "Pathao",
      codCall: "no_answer",
      page: 3,
      order: ORDER,
    });
    expect(
      parseParams(new URLSearchParams("tab=board&payment=card&cod_call=yes&page=-1&order=order_1")),
    ).toEqual(DEFAULTS);
  });

  it("writes only what differs from the defaults, and reads it back the same", () => {
    expect(toSearch(DEFAULTS)).toBe("");
    const p = { ...DEFAULTS, tab: "new" as const, courier: "none", page: 2, order: ORDER };
    expect(parseParams(new URLSearchParams(toSearch(p)))).toEqual(p);
  });

  it("asks the queue for the tab, the filters and the page, never the open order", () => {
    const path = queuePath({ ...DEFAULTS, tab: "paid", payment: "cod", page: 3, order: ORDER });
    const url = new URL(path, "http://x");
    expect(url.pathname).toBe("/admin/order-queue");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      tab: "paid",
      payment: "cod",
      limit: "50",
      offset: "100",
    });
  });

  it("never writes a search text, so no name or phone lands in the history", () => {
    expect(toSearch({ ...DEFAULTS, q: "01711000000" } as typeof DEFAULTS)).toBe("");
  });

  it("counts filters, not the tab or the open order", () => {
    expect(isFiltered({ ...DEFAULTS, tab: "new", order: ORDER })).toBe(false);
    expect(isFiltered({ ...DEFAULTS, courier: "none" })).toBe(true);
  });

  it("keeps a limited role's pager inside the first 200 rows", () => {
    expect(pageCount(1000, true)).toBe(4);
    expect(pageCount(1000, false)).toBe(20);
    expect(pageCount(0, false)).toBe(1);
  });
});

describe("orders requests", () => {
  it("searches Medusa's order list, a # in front or not", () => {
    const url = new URL(searchPath(`${"#"}1042`), "http://x");
    expect(url.pathname).toBe("/admin/orders");
    expect(url.searchParams.get("q")).toBe("1042");
    expect(url.searchParams.get("limit")).toBe("20");
  });

  it("reads one order with what orderAmounts needs, its parcels and notes, and its history", () => {
    const url = new URL(detailPath(ORDER), "http://x");
    expect(url.pathname).toBe(`/admin/orders/${ORDER}`);
    expect(url.searchParams.get("fields")?.split(",")).toEqual(
      expect.arrayContaining([
        "metadata",
        "item_discount_total",
        "credit_line_total",
        "promotions.code",
        "items.adjustments.amount",
        "items.tax_lines.rate",
        "shipping_methods.tax_lines.total",
        "fulfillments.labels.tracking_number",
      ]),
    );
    const h = new URL(historyPath(ORDER), "http://x");
    expect(h.pathname).toBe("/admin/audit");
    expect(h.searchParams.get("entity_id")).toBe(ORDER);
  });
});

describe("the drawer's amounts (orderAmounts, as the invoice)", () => {
  // ৳1,000 with a ৳100 coupon, 5% VAT inside, ৳120 delivery and ৳50 of store credit.
  const order = {
    id: ORDER,
    display_id: 1042,
    created_at: "2027-01-01T04:00:00Z",
    total: 970,
    item_total: 900,
    item_discount_total: 100,
    shipping_total: 120,
    credit_line_total: 50,
    promotions: [{ id: "promo_1", code: "SAVE100", is_automatic: false }],
    items: [
      {
        id: "ordli_1",
        title: "Dome",
        quantity: 1,
        unit_price: 1000,
        original_total: 1000,
        total: 900,
        adjustments: [{ code: "SAVE100", promotion_id: "promo_1", amount: 100 }],
        tax_lines: [{ rate: 5, total: 42.86 }],
      },
    ],
  };

  it("shows the products before the discount, the coupon, delivery and the credit once", () => {
    const a = amountRows(order);
    expect(a.rows).toEqual([
      { label: "Products", amount: 1000 },
      { label: "Coupon SAVE100", amount: -100 },
      { label: "Delivery", amount: 120 },
      { label: "Adjustment", amount: -50 },
    ]);
    expect(a.rows.reduce((t, r) => t + r.amount, 0)).toBe(a.total);
    expect(a.total).toBe(970);
    // The VAT is inside the total, shown after it.
    expect(a.vat).toEqual([{ label: "Includes VAT 5%", amount: 42.86 }]);
    // The line as ordered: before the discount, VAT inside.
    expect(a.items.map((i) => i.ordered)).toEqual([1000]);
  });

  it("keeps the invoice's rates, and its unit price with VAT on top after a part return", () => {
    // 2 × ৳1,000 with 7.5% VAT on top, one came back; a 1.5% online-payment fee; ৳120 delivery.
    const partReturn = {
      id: ORDER,
      display_id: 1043,
      created_at: "2027-01-01T04:00:00Z",
      total: 1230,
      item_total: 1110,
      item_discount_total: 0,
      shipping_total: 120,
      items: [
        {
          id: "ordli_1",
          title: "NVR",
          quantity: 2,
          unit_price: 1000,
          // Medusa works these out on the unit that remains.
          original_total: 1075,
          total: 1075,
          tax_lines: [{ rate: 7.5, total: 75 }],
          detail: { return_received_quantity: 1, return_dismissed_quantity: 0 },
        },
        {
          id: "ordli_fee",
          title: "Online payment fee",
          quantity: 1,
          unit_price: 35,
          total: 35,
          metadata: { payment_fee: { code: "bkash", percent: 1.5 } },
        },
      ],
    };
    const a = amountRows(partReturn);
    expect(a.rows).toEqual([
      { label: "Products", amount: 2150 },
      { label: "Returned items", amount: -1075 },
      { label: "Delivery", amount: 120 },
      { label: "Online payment fee (1.5%)", amount: 35 },
    ]);
    expect(a.rows.reduce((t, r) => t + r.amount, 0)).toBe(a.total);
    expect(a.vat).toEqual([{ label: "Includes VAT 7.5%", amount: 75 }]);
    // The fee is no product line; the product reads as ordered, ৳1,075 a unit with its VAT.
    expect(a.items.map((i) => [i.line.id, i.ordered, i.returned, i.unitPrice])).toEqual([
      ["ordli_1", 2150, 1, 1075],
    ]);
  });

  it("asks the queue for the day the order was placed, in Dhaka", () => {
    const url = new URL(dayQueuePath("2026-12-31T19:00:00Z"), "http://x");
    expect(url.searchParams.get("from")).toBe("2027-01-01");
    expect(url.searchParams.get("to")).toBe("2027-01-01");
    expect(url.searchParams.get("limit")).toBe("200");
  });
});

describe("how a row reads", () => {
  it("names a parcel's courier", () => {
    expect(courierLabel("own_delivery", "Own delivery")).toBe("Own delivery");
    expect(courierLabel("pathao", "Pathao")).toBe("Pathao");
    expect(courierLabel("redx", "Pathao")).toBe("redx");
    expect(courierLabel(null, "Pathao")).toBeNull();
  });

  it("says how old an order is in minutes, hours or days", () => {
    const now = Date.parse("2027-01-01T12:00:00Z");
    expect(ageText("2027-01-01T11:48:00Z", now)).toBe("12m");
    expect(ageText("2027-01-01T07:00:00Z", now)).toBe("5h");
    expect(ageText("2026-12-29T11:00:00Z", now)).toBe("3d");
    // A clock a little ahead never shows a negative age.
    expect(ageText("2027-01-01T12:01:00Z", now)).toBe("0m");
  });

  it("lists two items and counts the rest", () => {
    expect(
      itemsLine([
        { title: "Dome", quantity: 2 },
        { title: "Cable", quantity: 1 },
        { title: "NVR", quantity: 1 },
      ]),
    ).toBe("2 × Dome, 1 × Cable +1");
  });

  it("names the courier and tracking, a pickup, or a parcel with no courier yet", () => {
    const base = {
      courier: null,
      tracking_number: null,
      delivery: "inside_dhaka",
      status: "packed",
    } as const;
    expect(courierCell({ ...base, courier: "Pathao", tracking_number: "DX1" })).toBe(
      "Pathao · DX1",
    );
    expect(courierCell({ ...base, delivery: "pickup" })).toBe("Pickup at the showroom");
    expect(courierCell(base)).toBe("No courier yet");
    expect(courierCell({ ...base, status: "cancelled" })).toBe("");
  });

  it("reads notes and COD calls newest first, skipping anything not shaped like one", () => {
    const notes = notesOf({
      staff_notes: [
        { text: "Gift wrap", staff_name: "Sabbir", staff_id: "u1", at: "2027-01-01T10:00:00Z" },
        { text: "", at: "2027-01-01T11:00:00Z" },
        "junk",
      ],
      cod_call: [
        { outcome: "no_answer", note: "", staff_email: "a@x", at: "2027-01-01T09:00:00Z" },
        { outcome: "confirmed", note: "Evening", staff_email: null, at: "2027-01-01T12:00:00Z" },
        { outcome: "maybe", at: "2027-01-01T13:00:00Z" },
      ],
    });
    expect(notes.map((n) => [n.kind, n.text, n.by])).toEqual([
      ["call", "Evening", null],
      ["note", "Gift wrap", "Sabbir"],
      ["call", "", "a@x"],
    ]);
    expect(notesOf(null)).toEqual([]);
    expect(notesOf({ staff_notes: "x" })).toEqual([]);
  });

  it("writes the address as the customer gave it", () => {
    expect(
      addressLines({
        address_1: "House 4",
        address_2: "",
        city: "Dhaka",
        province: "Dhaka Division",
      }),
    ).toEqual(["House 4", "Dhaka, Dhaka Division"]);
    expect(addressLines(null)).toEqual([]);
  });

  it("turns an audit code into words", () => {
    expect(actionText("order.cod_call")).toBe("Order cod call");
  });
});

describe("a COD call and a staff note (issue 2405)", () => {
  it("sends a call only with a result, the note trimmed and within 500", () => {
    expect(codCallBody("", "rang twice")).toBeNull();
    expect(codCallBody("confirmed", "  ok, evening  ")).toEqual({
      outcome: "confirmed",
      note: "ok, evening",
    });
    expect(codCallBody("no_answer", "")).toEqual({ outcome: "no_answer", note: "" });
    expect(codCallBody("call_again", "x".repeat(500))).not.toBeNull();
    expect(codCallBody("call_again", "x".repeat(501))).toBeNull();
  });

  it("sends a note only with text, trimmed and within 1,000", () => {
    expect(staffNoteBody("   ")).toBeNull();
    expect(staffNoteBody(" গ্রাহক সন্ধ্যায় চান \n")).toEqual({ text: "গ্রাহক সন্ধ্যায় চান" });
    expect(staffNoteBody("x".repeat(1000))).not.toBeNull();
    expect(staffNoteBody("x".repeat(1001))).toBeNull();
  });

  it("writes to the order's own routes and names a refusal", () => {
    expect(codCallPath(ORDER)).toBe(`/admin/orders/${ORDER}/cod-call`);
    expect(notesPath(ORDER)).toBe(`/admin/orders/${ORDER}/notes`);
    expect(writeFailure(403)).toBe("forbidden");
    expect(writeFailure(404)).toBe("notFound");
    expect(writeFailure(400)).toBe("other");
    expect(writeFailure(null)).toBe("other");
  });
});
