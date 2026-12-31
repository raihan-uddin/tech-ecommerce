import { describe, expect, it } from "vitest";
import { refuse } from "../src/lib/admin-api.ts";
import {
  DEFAULTS,
  PAGE_SIZE,
  buildRows,
  changeOf,
  inPool,
  marginFloor,
  overviewPath,
  parseParams,
  parsePrice,
  saveRequests,
  toSearch,
  variantsPath,
  type Pricing,
  type Row,
} from "../src/lib/prices-table.ts";

const pricing = (p: Partial<Pricing> = {}): Pricing => ({
  variant_id: "variant_1",
  amount: 5000,
  shop_amount: 5000,
  region_amount: null,
  card_amount: null,
  call_for_price: false,
  price_updated_at: null,
  ...p,
});
const row = (p: Partial<Pricing> = {}): Row => ({
  variantId: "variant_1",
  productId: "prod_1",
  title: "Dome",
  variant: null,
  sku: "D-1",
  thumbnail: null,
  pricing: pricing(p),
});

describe("URL state", () => {
  it("reads and writes the filters, leaving out the defaults", () => {
    const p = parseParams(
      new URLSearchParams("q=dome&brand=brand_1&category=pcat_1&subcats=no&noprice=1&page=3"),
    );
    expect(p).toEqual({
      tab: "all",
      stock: "",
      q: "dome",
      brand: "brand_1",
      category: "pcat_1",
      subcats: false,
      noPrice: true,
      page: 3,
    });
    expect(toSearch(p)).toBe("q=dome&brand=brand_1&category=pcat_1&subcats=no&noprice=1&page=3");
    expect(toSearch(DEFAULTS)).toBe("");
  });

  it("drops what is not a valid value", () => {
    expect(
      parseParams(
        new URLSearchParams("brand=a/b&category=..&page=-2&noprice=yes&stock=low&tab=draft"),
      ),
    ).toEqual(DEFAULTS);
    expect(parseParams(new URLSearchParams(`q=${"x".repeat(150)}`)).q).toHaveLength(100);
  });

  it("asks the overview for one page of products with the filters", () => {
    const path = overviewPath({ ...DEFAULTS, brand: "brand_1", noPrice: true, page: 2 });
    const q = new URLSearchParams(path.split("?")[1]);
    expect(path.startsWith("/admin/products-overview?")).toBe(true);
    expect(q.get("limit")).toBe(String(PAGE_SIZE));
    expect(q.get("offset")).toBe(String(PAGE_SIZE));
    expect(q.get("brand")).toBe("brand_1");
    expect(q.get("also")).toBe("no_price");
    expect(q.has("subcats")).toBe(false);
    expect(q.get("tab")).toBe("all");
  });

  it("reads the variants of a whole page in one request the pass-through lets through", () => {
    const ids = Array.from(
      { length: PAGE_SIZE },
      (_, i) => `prod_01JG3Z8Q4W5E6R7T8Y9W0V${String(i).padStart(4, "0")}`,
    );
    const path = variantsPath(ids);
    const [pathname, search] = path.split("?");
    expect(new URLSearchParams(search).getAll("id[]")).toEqual(ids);
    expect(
      refuse({
        method: "GET",
        path: pathname!,
        search: `?${search}`,
        site: "same-origin",
        contentType: null,
        contentLength: null,
      }),
    ).toBeNull();
  });
});

describe("buildRows", () => {
  it("one row per variant, in the overview's order; the variant's name only when there are several", () => {
    const rows = buildRows(
      [
        { id: "prod_b", title: "B", thumbnail: null },
        { id: "prod_a", title: "A", thumbnail: "/a.png" },
      ],
      [
        {
          id: "prod_a",
          variants: [{ id: "variant_a", title: "Default", sku: "A-1" }],
        },
        {
          id: "prod_b",
          variants: [
            { id: "variant_b1", title: "2 MP", sku: "B-2" },
            { id: "variant_b2", title: "4 MP", sku: null },
          ],
        },
      ],
      new Map([
        ["variant_a", pricing({ variant_id: "variant_a" })],
        ["variant_b1", pricing({ variant_id: "variant_b1" })],
        ["variant_b2", pricing({ variant_id: "variant_b2", amount: null })],
      ]),
    );
    expect(rows.map((r) => [r.variantId, r.title, r.variant, r.sku])).toEqual([
      ["variant_b1", "B", "2 MP", "B-2"],
      ["variant_b2", "B", "4 MP", null],
      ["variant_a", "A", null, "A-1"],
    ]);
  });
});

describe("parsePrice", () => {
  it("takes whole taka above 0 up to the server's limit", () => {
    expect(parsePrice("5000")).toBe(5000);
    expect(parsePrice(" 1,25,000 ")).toBe(125000);
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("0")).toBe("whole");
    expect(parsePrice("4999.5")).toBe("whole");
    expect(parsePrice("-5")).toBe("whole");
    expect(parsePrice("abc")).toBe("whole");
    expect(parsePrice("100000000")).toBe(100_000_000);
    expect(parsePrice("100000001")).toBe("too_high");
  });
});

describe("changeOf", () => {
  it("nothing typed, or the same price, is no change", () => {
    expect(changeOf(row(), undefined)).toBeNull();
    expect(changeOf(row(), { price: "5000" })).toBeNull();
    expect(changeOf(row({ amount: null }), {})).toBeNull();
  });

  it("a new price", () => {
    expect(changeOf(row(), { price: "5200" })).toEqual({ amount: 5200 });
    expect(changeOf(row(), { price: "52.5" })).toBe("whole");
    // A price cannot be emptied.
    expect(changeOf(row(), { price: "" })).toBe("required");
  });

  it("call for price on: only the switch is sent, whatever was typed", () => {
    expect(changeOf(row(), { callForPrice: true, price: "1" })).toEqual({ callForPrice: true });
  });

  it("call for price off needs a price in the same row", () => {
    const cfp = row({ amount: null, call_for_price: true });
    expect(changeOf(cfp, { callForPrice: false })).toBe("required");
    expect(changeOf(cfp, { callForPrice: false, price: "" })).toBe("required");
    expect(changeOf(cfp, { callForPrice: false, price: "4500" })).toEqual({
      callForPrice: false,
      amount: 4500,
    });
    // A price typed while it stays on is not sent.
    expect(changeOf(cfp, { price: "4500" })).toBeNull();
  });
});

describe("saveRequests", () => {
  it("a price goes through the one server rule, removing the region price", () => {
    expect(saveRequests("variant_1", { amount: 5200 })).toEqual([
      {
        path: "/admin/variants/variant_1/shop-price",
        body: { amount: 5200, remove_region: true },
      },
    ]);
  });

  it("call for price goes first, so switching it off lets the price be set", () => {
    expect(saveRequests("variant_1", { callForPrice: false, amount: 4500 })).toEqual([
      {
        path: "/admin/variants/variant_1/pricing",
        body: { card_amount: null, call_for_price: false },
      },
      {
        path: "/admin/variants/variant_1/shop-price",
        body: { amount: 4500, remove_region: true },
      },
    ]);
    expect(saveRequests("variant_1", { callForPrice: true })).toHaveLength(1);
  });
});

describe("marginFloor", () => {
  it("flags a price below cost plus the minimum margin, with the lowest price that keeps it", () => {
    const withCost = pricing({ cost_amount: 4000, min_margin_pct: 20 });
    expect(marginFloor(withCost, 4999)).toBe(5000);
    expect(marginFloor(withCost, 5000)).toBeNull();
    // Below cost when no minimum margin is set.
    expect(marginFloor(pricing({ cost_amount: 4000, min_margin_pct: 0 }), 3999)).toBe(4000);
  });

  it("never flags without the cost (roles without cost.view), or without a new price", () => {
    expect(marginFloor(pricing(), 1)).toBeNull();
    expect(marginFloor(pricing({ cost_amount: null, min_margin_pct: 20 }), 1)).toBeNull();
    expect(marginFloor(pricing({ cost_amount: 4000, min_margin_pct: 20 }), undefined)).toBeNull();
  });
});

describe("inPool", () => {
  it("keeps the order and never runs more than the limit at once", async () => {
    let running = 0;
    let most = 0;
    const out = await inPool([5, 1, 4, 2, 3], 2, async (n) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, n));
      running -= 1;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(most).toBe(2);
  });
});
