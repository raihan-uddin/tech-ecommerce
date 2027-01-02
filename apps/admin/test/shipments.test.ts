import { describe, expect, it } from "vitest";
import {
  codText,
  daysText,
  DEFAULTS,
  isDay,
  isFiltered,
  labelsHref,
  parcelName,
  parseParams,
  printable,
  rangeText,
  share,
  shipmentsHref,
  shipmentsPath,
  statusText,
  toSearch,
  trackingHref,
} from "../src/lib/shipments.ts";

const ORDER = "order_01JG3Z8Q4W5E6R7T8Y9W0V1000";
const OTHER = "order_01JG3Z8Q4W5E6R7T8Y9W0V1001";

describe("shipments URL state (issue 581)", () => {
  it("reads known values and drops everything else", () => {
    const p = parseParams(
      new URLSearchParams(
        `tab=failed&courier=Own+delivery&counted=1&from=2026-12-01&to=2026-12-31&page=2&order=${ORDER}&q=017`,
      ),
    );
    expect(p).toEqual({
      tab: "failed",
      courier: "Own delivery",
      counted: true,
      from: "2026-12-01",
      to: "2026-12-31",
      page: 2,
      order: ORDER,
    });
    expect(parseParams(new URLSearchParams(toSearch(p)))).toEqual(p);
    expect(
      parseParams(new URLSearchParams("tab=lost&from=2026-02-30&to=tomorrow&page=0&order=x")),
    ).toEqual(DEFAULTS);
    expect(shipmentsHref({})).toBe("/orders/shipments");
  });

  it("a half-typed day is none", () => {
    expect(["0002-01-05", "2026-13-01", "2026-12-1", ""].filter(isDay)).toEqual([]);
    expect(isDay("2027-01-05")).toBe(true);
  });

  it("asks the server for the tab, the filters and the page, never the open order", () => {
    expect(shipmentsPath({ ...DEFAULTS, page: 2, order: ORDER })).toBe(
      "/admin/shipments?status=all&limit=50&offset=50",
    );
    const url = new URL(
      shipmentsPath({
        ...DEFAULTS,
        tab: "on_hold",
        courier: "none",
        counted: true,
        from: "2026-12-01",
      }),
      "http://x",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      status: "on_hold",
      limit: "50",
      offset: "0",
      courier: "none",
      counted: "1",
      from: "2026-12-01",
    });
    expect(isFiltered({ ...DEFAULTS, counted: true })).toBe(true);
    expect(isFiltered({ ...DEFAULTS, tab: "failed" })).toBe(false);
    expect(isFiltered({ ...DEFAULTS, to: "2026-12-01" })).toBe(true);
  });

  it("says the days the list is about", () => {
    expect(rangeText("2026-12-01", "2026-12-31")).toBe("Parcels packed 1 Dec 2026 – 31 Dec 2026.");
    expect(rangeText("2026-12-01", "2026-12-01")).toBe("Parcels packed on 1 Dec 2026.");
    expect(rangeText("2026-12-01", undefined)).toBe("Parcels packed since 1 Dec 2026.");
    expect(rangeText(undefined, "2026-12-01")).toBe("Parcels packed until 1 Dec 2026.");
    expect(rangeText(undefined, undefined)).toBeNull();
  });
});

describe("how a parcel reads", () => {
  const row = {
    group: "on_the_way",
    status: "handed_to_courier",
    own_delivery: false,
    not_arrived: null,
  } as const;

  it("the exact step, and never a wrong one", () => {
    expect(statusText(row)).toBe("Handed to courier");
    expect(statusText({ ...row, own_delivery: true })).toBe("On the way");
    expect(statusText({ ...row, group: "on_hold", status: "failed_attempt" })).toBe("On hold");
    expect(statusText({ ...row, group: "failed", status: "failed_attempt" })).toBe(
      "Failed attempt",
    );
    expect(statusText({ ...row, group: "waiting", status: null })).toBe("Waiting for a courier");
    expect(statusText({ ...row, group: "returning", not_arrived: "lost" })).toBe("Lost");
    expect(statusText({ ...row, status: "new_word" })).toBe("On the way");
  });

  it("the parcel's name and its cash", () => {
    expect(parcelName({ display_id: 7, parcel: { n: 1, count: 1 } })).toBe("#7");
    expect(parcelName({ display_id: 7, parcel: { n: 2, count: 3 } })).toBe("#7 (2/3)");
    expect(codText({ cod_amount: 2500, sandbox: false })).toBe("৳2,500");
    expect(codText({ cod_amount: 0, sandbox: false })).toBe("No cash");
    expect(codText({ cod_amount: null, sandbox: false })).toBe("Check the order");
    expect(codText({ cod_amount: null, sandbox: true })).toBe("Test, no cash");
  });

  it("links a tracking number only to a web address", () => {
    const href = (tracking_url: string | null, sandbox = false) =>
      trackingHref({ tracking_url, sandbox });
    expect(href("https://courier.example/DX1")).toBe("https://courier.example/DX1");
    expect(href("javascript:alert(1)")).toBeNull();
    expect(href("DX1")).toBeNull();
    expect(href(null)).toBeNull();
    expect(href("https://courier.example/DX1", true)).toBeNull();
  });

  it("labels: one PDF, each order once, only for parcels that still have to arrive", () => {
    expect(
      labelsHref([{ order_id: ORDER }, { order_id: ORDER }, { order_id: OTHER }], "a4", "bn"),
    ).toBe(`/api/admin/parcel-labels?size=a4&locale=bn&order_ids=${ORDER},${OTHER}`);
    expect(printable({ group: "waiting", order_id: ORDER })).toBe(true);
    expect(printable({ group: "delivered", order_id: ORDER })).toBe(false);
    expect(printable({ group: "returning", order_id: ORDER })).toBe(false);
    expect(printable({ group: "booked", order_id: "order_1" })).toBe(false);
  });
});

describe("courier performance", () => {
  it("counts first; a percentage only from 10 parcels on", () => {
    expect(share(3, 4)).toEqual({ text: "3 of 4", percent: null });
    expect(share(9, 9).percent).toBeNull();
    expect(share(7, 10)).toEqual({ text: "7 of 10", percent: "70%" });
    expect(share(1, 1200)).toEqual({ text: "1 of 1,200", percent: "under 1%" });
    expect(share(1199, 1200).percent).toBe("over 99%");
    expect([share(0, 12).percent, share(12, 12).percent]).toEqual(["0%", "100%"]);
  });

  it("days in words", () => {
    expect([null, 0.4, 1, 1.8].map(daysText)).toEqual([null, "Under 1 day", "1 day", "1.8 days"]);
  });
});
