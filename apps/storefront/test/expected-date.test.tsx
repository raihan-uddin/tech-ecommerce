import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ExpectedDate } from "../src/components/stock/ExpectedDate.tsx";
import { expectedDateOf, expectedDay, isExpected } from "../src/lib/catalog/expected-date.ts";
import { hitToCard } from "../src/lib/catalog/meili.ts";
import { toProductDetail, withVariant } from "../src/lib/catalog/product-detail.ts";
import { toCardProduct } from "../src/lib/catalog/products.ts";

// "Expected around {date}" (issue 319). The rule: shown from now through the expected day itself
// (today counts, as in the backend's `expected_date >= today`), gone the day after; days are
// Bangladesh days, whatever the server's or the visitor's time zone.

describe("isExpected", () => {
  // 10 Jan 2027, 12:00 in Dhaka.
  const noon = new Date("2027-01-10T06:00:00Z");
  it("shows a future date", () => expect(isExpected("2027-01-15", noon)).toBe(true));
  it("shows today", () => expect(isExpected("2027-01-10", noon)).toBe(true));
  it("hides a past date", () => expect(isExpected("2027-01-09", noon)).toBe(false));

  it("counts the day in Dhaka, not in UTC or the visitor's zone", () => {
    // 10 Jan 23:30 UTC is already 11 Jan 05:30 in Dhaka: the 10th has passed.
    const lateUtc = new Date("2027-01-10T23:30:00Z");
    expect(isExpected("2027-01-10", lateUtc)).toBe(false);
    expect(isExpected("2027-01-11", lateUtc)).toBe(true);
    // 9 Jan 18:30 UTC is 10 Jan 00:30 in Dhaka: the 9th has passed although UTC is still on it.
    expect(isExpected("2027-01-09", new Date("2027-01-09T18:30:00Z"))).toBe(false);
  });
});

describe("expectedDateOf", () => {
  it("takes a real calendar date only", () => {
    expect(expectedDateOf("2027-01-15")).toBe("2027-01-15");
    for (const bad of [undefined, null, "", "soon", "2027-1-5", "2027-02-30", 20270115])
      expect(expectedDateOf(bad)).toBeUndefined();
  });
});

describe("expectedDay", () => {
  it("is day and month in English", () =>
    expect(expectedDay("2027-01-05", "en")).toBe("5 January"));
  it("has the Bangla month name and Latin digits on /bn, like every date on the site", () => {
    // Months whose Bangla spelling is the same in every ICU version.
    expect(expectedDay("2027-03-05", "bn")).toBe("5 মার্চ");
    expect(expectedDay("2026-12-31", "bn")).toBe("31 ডিসেম্বর");
  });
});

describe("expectedDate on the product", () => {
  const record = (over: Record<string, unknown>) =>
    ({
      id: "prod_1",
      handle: "camera",
      title: "Camera",
      thumbnail: "https://example.com/a.jpg",
      created_at: "2026-12-01T00:00:00.000Z",
      metadata: {},
      variants: [{ id: "var_1", calculated_price: { calculated_amount: 1000 } }],
      ...over,
    }) as Parameters<typeof toCardProduct>[0];

  it("is carried only when out of stock", () => {
    expect(
      toCardProduct(record({ stock_state: "out", expected_date: "2027-01-15" })).expectedDate,
    ).toBe("2027-01-15");
    expect(toCardProduct(record({ stock_state: "out" })).expectedDate).toBeUndefined();
    expect(
      toCardProduct(record({ stock_state: "in", expected_date: "2027-01-15" })).expectedDate,
    ).toBeUndefined();
    expect(
      toCardProduct(record({ stock_state: "out", expected_date: "next week" })).expectedDate,
    ).toBeUndefined();
  });

  it("comes from the search document too", () => {
    const doc = { id: "prod_1", handle: "camera", title: "Camera" };
    expect(
      hitToCard({ ...doc, stock_state: "out", expected_date: "2027-01-15" }).expectedDate,
    ).toBe("2027-01-15");
    expect(hitToCard({ ...doc, stock_state: "out" }).expectedDate).toBeUndefined();
  });

  it("follows the chosen variant on the product page", () => {
    const price = { calculated_price: { calculated_amount: 1000 } };
    const p = toProductDetail(
      record({
        stock_state: "in",
        variants: [
          { id: "var_1", ...price, stock_state: "in" },
          { id: "var_2", ...price, stock_state: "out", expected_date: "2027-01-15" },
        ],
      }) as Parameters<typeof toProductDetail>[0],
      "en",
    );
    expect(p.expectedDate).toBeUndefined();
    expect(withVariant(p, p.variants[1]!).expectedDate).toBe("2027-01-15");
    expect(
      withVariant(withVariant(p, p.variants[1]!), p.variants[0]!).expectedDate,
    ).toBeUndefined();
  });
});

describe("ExpectedDate", () => {
  it("is in the server HTML as given: the browser alone hides a date that has passed", () => {
    const html = renderToStaticMarkup(
      <ExpectedDate date="2020-01-01">Expected around</ExpectedDate>,
    );
    expect(html).toBe('<span data-testid="expected-date" class="">Expected around</span>');
  });
});
