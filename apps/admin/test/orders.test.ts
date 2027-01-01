import { describe, expect, it } from "vitest";
import {
  DEFAULTS,
  actionText,
  addressLines,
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
} from "../src/lib/orders.ts";

const ORDER = "order_01JG3Z8Q4W5E6R7T8Y9W0V1000";

describe("orders URL state", () => {
  it("reads known values and drops everything else", () => {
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
      q: `${"#"}1042`,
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

  it("counts filters, not the tab, the search or the open order", () => {
    expect(isFiltered({ ...DEFAULTS, tab: "new", q: "x", order: ORDER })).toBe(false);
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

  it("reads one order with its items, parcels and notes, and its history by id", () => {
    const url = new URL(detailPath(ORDER), "http://x");
    expect(url.pathname).toBe(`/admin/orders/${ORDER}`);
    expect(url.searchParams.get("fields")?.split(",")).toEqual(
      expect.arrayContaining(["metadata", "*items", "*shipping_address", "*fulfillments.labels"]),
    );
    const h = new URL(historyPath(ORDER), "http://x");
    expect(h.pathname).toBe("/admin/audit");
    expect(h.searchParams.get("entity_id")).toBe(ORDER);
  });
});

describe("how a row reads", () => {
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
