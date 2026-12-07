import { describe, expect, it } from "vitest";
import {
  buildFlashDeal,
  claimedSummary,
  formatDealEnd,
  timeLeft,
  twoDigits,
  type FlashDealRecord,
} from "../src/lib/catalog/flash-deal.ts";
import type { ProductRecord } from "../src/lib/catalog/products.ts";
import { dealsUrls } from "../src/lib/sitemap.ts";

// Flash deals (issue 1073): what the home section and /deals show of the backend's answer.

const NOW = new Date("2026-12-10T06:00:00Z");
const LIST = "plist_flash";

const product = (
  id: string,
  over: {
    price?: number;
    original?: number;
    list?: string | null;
    stock?: "in" | "out";
    callForPrice?: boolean;
  } = {},
): ProductRecord => ({
  id,
  handle: id,
  title: id,
  thumbnail: "https://media.shop.test/p.webp",
  metadata: {},
  stock_state: over.stock ?? "in",
  variants: [
    {
      id: `v_${id}`,
      price_info: { call_for_price: over.callForPrice ?? false },
      calculated_price: {
        calculated_amount: over.price ?? 800,
        original_amount: over.original ?? 1000,
        calculated_price: { price_list_id: over.list === undefined ? LIST : over.list },
      },
    },
  ],
});

const record = (over: Partial<FlashDealRecord> = {}): FlashDealRecord => ({
  id: LIST,
  starts_at: "2026-12-10T00:00:00Z",
  ends_at: "2026-12-10T08:14:37Z",
  products: [
    { id: "a", quantity: null, claimed: null },
    { id: "b", quantity: null, claimed: null },
  ],
  ...over,
});

describe("buildFlashDeal", () => {
  it("no deal, no section: null without a record, at the end time and after it", () => {
    const products = [product("a")];
    expect(buildFlashDeal(null, products, NOW)).toBeNull();
    expect(buildFlashDeal(record({ ends_at: NOW.toISOString() }), products, NOW)).toBeNull();
    expect(buildFlashDeal(record({ ends_at: "2026-12-10T05:59:59Z" }), products, NOW)).toBeNull();
    expect(buildFlashDeal(record({ ends_at: "not a date" }), products, NOW)).toBeNull();
    expect(buildFlashDeal(record(), products, NOW)?.endsAt).toBe("2026-12-10T08:14:37Z");
  });

  it("shows only products whose price comes from the deal's own price list", () => {
    const deal = buildFlashDeal(
      record(),
      [product("a"), product("b", { list: "plist_other" }), product("c", { list: null })],
      NOW,
    );
    expect(deal?.products.map((p) => p.id)).toEqual(["a"]);
    // None qualifies: no section at all.
    expect(buildFlashDeal(record(), [product("b", { list: null })], NOW)).toBeNull();
    expect(buildFlashDeal(record(), [], NOW)).toBeNull();
  });

  it("leaves out call-for-price products: there is no deal price to show", () => {
    expect(buildFlashDeal(record(), [product("a", { callForPrice: true })], NOW)).toBeNull();
  });

  it("orders in stock first, then the biggest saving; keeps the former price", () => {
    const deal = buildFlashDeal(
      record(),
      [
        product("small", { price: 900 }),
        product("out", { price: 100, stock: "out" }),
        product("big", { price: 500 }),
      ],
      NOW,
    );
    expect(deal?.products.map((p) => p.id)).toEqual(["big", "small", "out"]);
    expect(deal?.products[0]).toMatchObject({ price: 500, compareAt: 1000 });
  });

  it("has no claimed summary when staff entered no quantity", () => {
    expect(buildFlashDeal(record(), [product("a"), product("b")], NOW)?.claimed).toBeNull();
  });

  it("adds up quantity and claimed units of the products shown", () => {
    const deal = buildFlashDeal(
      record({
        products: [
          { id: "a", quantity: 1000, claimed: 620 },
          { id: "b", quantity: 1000, claimed: 620 },
          // Not shown (its price is not the deal's): not counted either.
          { id: "c", quantity: 5000, claimed: 0 },
        ],
      }),
      [product("a"), product("b"), product("c", { list: null })],
      NOW,
    );
    expect(deal?.claimed).toEqual({ percent: 62, left: 760 });
  });
});

describe("a sold-out product (its deal quantity is used up)", () => {
  // The backend took its prices out of the list: the Store API prices it normally again.
  const soldOut = product("a", { list: null, price: 1000 });

  it("leaves the row but stays in the claimed bar", () => {
    const deal = buildFlashDeal(
      record({
        products: [
          { id: "a", quantity: 10, claimed: 10, sold_out: true },
          { id: "b", quantity: 10, claimed: 5 },
        ],
      }),
      [soldOut, product("b")],
      NOW,
    );
    expect(deal?.products.map((p) => p.id)).toEqual(["b"]);
    expect(deal?.claimed).toEqual({ percent: 75, left: 5 });
  });

  it("is no deal at all when every product is sold out", () => {
    expect(
      buildFlashDeal(
        record({ products: [{ id: "a", quantity: 10, claimed: 10, sold_out: true }] }),
        [soldOut],
        NOW,
      ),
    ).toBeNull();
  });
});

describe("claimedSummary", () => {
  it("counts only rows with a quantity", () => {
    expect(
      claimedSummary([
        { quantity: 10, claimed: 4 },
        { quantity: null, claimed: null },
      ]),
    ).toEqual({ percent: 40, left: 6 });
    expect(claimedSummary([{ quantity: null, claimed: null }])).toBeNull();
    expect(claimedSummary([{ quantity: 0, claimed: 0 }])).toBeNull();
    expect(claimedSummary([])).toBeNull();
  });

  it("never passes 100 % and says 100 % only when everything is claimed", () => {
    expect(claimedSummary([{ quantity: 10, claimed: 25 }])).toEqual({ percent: 100, left: 0 });
    expect(claimedSummary([{ quantity: 1000, claimed: 999 }])).toEqual({ percent: 99, left: 1 });
    expect(claimedSummary([{ quantity: 10, claimed: -3 }])).toEqual({ percent: 0, left: 10 });
  });
});

describe("countdown", () => {
  const end = new Date("2026-12-10T08:14:37Z").getTime();

  it("splits the time left into hours, minutes and seconds", () => {
    expect(timeLeft(end, NOW.getTime())).toEqual({ hours: 2, minutes: 14, seconds: 37 });
    expect(timeLeft(end, end - 1000)).toEqual({ hours: 0, minutes: 0, seconds: 1 });
  });

  it("keeps counting hours past a day", () => {
    expect(timeLeft(end + 3 * 86_400_000, NOW.getTime())?.hours).toBe(74);
  });

  it("is over at the end time, after it, and for a bad date", () => {
    expect(timeLeft(end, end)).toBeNull();
    expect(timeLeft(end, end + 5000)).toBeNull();
    expect(timeLeft(end, end - 400)).toBeNull();
    expect(timeLeft(Number.NaN, NOW.getTime())).toBeNull();
  });

  it("pads to two Latin digits", () => {
    expect(twoDigits(7)).toBe("07");
    expect(twoDigits(120)).toBe("120");
  });

  it("says the end in Dhaka time with Latin digits on both locales", () => {
    // 18:29 UTC is 00:29 the next day in Dhaka (UTC+6).
    const en = formatDealEnd("2026-12-10T18:29:00Z", "en");
    expect(en).toMatch(/11 December/);
    expect(en).toMatch(/12:29\s?am/i);
    const bn = formatDealEnd("2026-12-10T18:29:00Z", "bn");
    expect(bn).toMatch(/11 ডিসেম্বর/);
    expect(bn).toMatch(/12:29/);
    expect(bn).not.toMatch(/[০-৯]/);
  });
});

describe("dealsUrls (sitemap)", () => {
  const origin = "https://shop.test";

  it("lists /deals and /bn/deals with hreflang only while a deal is live", () => {
    expect(dealsUrls(origin, ["en", "bn"], false)).toEqual([]);
    const urls = dealsUrls(origin, ["en", "bn"], true);
    expect(urls.map((u) => u.loc)).toEqual([
      "https://shop.test/deals",
      "https://shop.test/bn/deals",
    ]);
    expect(urls[0]!.alternates).toMatchObject({
      en: "https://shop.test/deals",
      bn: "https://shop.test/bn/deals",
    });
  });
});
