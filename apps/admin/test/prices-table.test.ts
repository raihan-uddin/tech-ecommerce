import { describe, expect, it } from "vitest";
import { refuse } from "../src/lib/admin-api.ts";
import { ApiError } from "../src/lib/api-state.ts";
import {
  DEFAULTS,
  PAGE_SIZE,
  buildRows,
  cardFixOf,
  changeOf,
  inPool,
  marginFloor,
  overviewPath,
  parseParams,
  parsePrice,
  saveRequest,
  saveRow,
  toSearch,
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
      needs: ["no_price"],
      page: 3,
    });
    // Links from before the Needs work chips (issue 2367) still work; written as needs=.
    expect(toSearch(p)).toBe(
      "q=dome&brand=brand_1&category=pcat_1&subcats=no&needs=no_price&page=3",
    );
    // Only No price of the chips applies here.
    expect(parseParams(new URLSearchParams("needs=needs_photo,no_price")).needs).toEqual([
      "no_price",
    ]);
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
    const path = overviewPath({ ...DEFAULTS, brand: "brand_1", needs: ["no_price"], page: 2 });
    const q = new URLSearchParams(path.split("?")[1]);
    expect(path.startsWith("/admin/products-overview?")).toBe(true);
    expect(q.get("limit")).toBe(String(PAGE_SIZE));
    expect(q.get("offset")).toBe(String(PAGE_SIZE));
    expect(q.get("brand")).toBe("brand_1");
    expect(q.get("also")).toBe("no_price");
    expect(q.has("subcats")).toBe(false);
    expect(q.get("tab")).toBe("all");
  });

  it("reads the page's products with their variants in one request (issue 2353)", () => {
    const path = overviewPath({ ...DEFAULTS, page: 2 });
    const [pathname, search] = path.split("?");
    expect(pathname).toBe("/admin/products-overview");
    expect(new URLSearchParams(search).get("variants")).toBe("true");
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

describe("saveRequest", () => {
  it("a price goes through the one server rule, removing the region price", () => {
    expect(saveRequest("variant_1", { amount: 5200 })).toEqual({
      path: "/admin/variants/variant_1/shop-price",
      body: { amount: 5200, remove_region: true },
    });
  });

  it("call for price off and the card price go with the price, in one request", () => {
    expect(saveRequest("variant_1", { callForPrice: false, amount: 4500, card: 4700 })).toEqual({
      path: "/admin/variants/variant_1/shop-price",
      body: { amount: 4500, remove_region: true, call_for_price: false, card_amount: 4700 },
    });
    expect(saveRequest("variant_1", { amount: 4500, card: null }).body).toEqual({
      amount: 4500,
      remove_region: true,
      card_amount: null,
    });
  });

  it("call for price on goes to the pricing route, deleting the card price", () => {
    expect(saveRequest("variant_1", { callForPrice: true })).toEqual({
      path: "/admin/variants/variant_1/pricing",
      body: { card_amount: null, call_for_price: true },
    });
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

describe("changeOf and the card price", () => {
  it("a price the card price no longer fits sends the suggested card price with it", () => {
    const withCard = row({ card_amount: 6000 });
    // 6000 must lie between the price and 1.5 × it: 4000–6000 fits, and nothing more is sent.
    expect(changeOf(withCard, { price: "4000" })).toEqual({ amount: 4000 });
    expect(changeOf(withCard, { price: "6000" })).toEqual({ amount: 6000 });
    // Outside: the same markup (6000 / 5000 = 1.2) over the new price.
    expect(changeOf(withCard, { price: "3000" })).toEqual({ amount: 3000, card: 3600 });
    expect(changeOf(withCard, { price: "6001" })).toEqual({ amount: 6001, card: 7201 });
    // Call for price on sends no price, so the card price does not matter.
    expect(changeOf(withCard, { price: "1", callForPrice: true })).toEqual({ callForPrice: true });
  });

  it("a typed card price must fit; it can be removed instead", () => {
    const withCard = row({ card_amount: 6000 });
    expect(changeOf(withCard, { price: "3000", card: "4000" })).toEqual({
      amount: 3000,
      card: 4000,
    });
    expect(changeOf(withCard, { price: "3000", card: "4501" })).toBe("card");
    expect(changeOf(withCard, { price: "3000", card: "2999" })).toBe("card");
    expect(changeOf(withCard, { price: "3000", card: "" })).toBe("card");
    expect(changeOf(withCard, { price: "3000", card: "1", removeCard: true })).toEqual({
      amount: 3000,
      card: null,
    });
  });

  it("cardFixOf gives the suggestion and limits only while a card price is needed", () => {
    const withCard = row({ card_amount: 6000 });
    expect(cardFixOf(withCard, { price: "3000" })).toEqual({
      card: 6000,
      suggested: 3600,
      min: 3000,
      max: 4500,
    });
    expect(cardFixOf(withCard, { price: "4500" })).toBeNull();
    expect(cardFixOf(withCard, { price: "abc" })).toBeNull();
    expect(cardFixOf(withCard, { price: "3000", callForPrice: true })).toBeNull();
    expect(cardFixOf(row(), { price: "3000" })).toBeNull();
    expect(cardFixOf(withCard, undefined)).toBeNull();
  });
});

describe("saveRow", () => {
  const api = (answers: {
    get?: Pricing;
    post?: Record<string, (body: Record<string, unknown>) => Pricing>;
  }) => {
    const calls: string[] = [];
    return {
      calls,
      get: async (path: string) => {
        calls.push(`GET ${path}`);
        return answers.get ?? pricing();
      },
      post: async (path: string, body: Record<string, unknown>) => {
        calls.push(`POST ${path} ${JSON.stringify(body)}`);
        const fn = answers.post?.[path.split("/").pop()!];
        if (!fn) throw new Error("not scripted");
        return fn(body);
      },
    };
  };
  const fail = (status: number) => () => {
    throw new ApiError(status);
  };

  it("reads again first and writes nothing when the prices changed meanwhile", async () => {
    const now = pricing({ amount: 5100, shop_amount: 5100 });
    const fake = api({ get: now });
    const out = await saveRow(row(), { amount: 5200 }, fake);
    expect(out).toEqual({ ok: false, reason: "conflict", pricing: now });
    expect(fake.calls).toEqual(["GET /admin/variants/variant_1/pricing"]);
  });

  it("saves through the shop-price rule and answers with the new prices", async () => {
    const after = pricing({ amount: 5200, shop_amount: 5200 });
    const fake = api({ post: { "shop-price": () => after } });
    expect(await saveRow(row(), { amount: 5200 }, fake)).toEqual({ ok: true, pricing: after });
  });

  it("switches call for price off with the price in one request; a failure changes nothing", async () => {
    const cfp = row({ amount: null, shop_amount: null, call_for_price: true });
    const fake = api({ get: cfp.pricing, post: { "shop-price": fail(503) } });
    const out = await saveRow(cfp, { callForPrice: false, amount: 4500 }, fake);
    expect(out).toEqual({ ok: false, reason: "unavailable", pricing: cfp.pricing });
    expect(fake.calls.slice(1)).toEqual([
      'POST /admin/variants/variant_1/shop-price {"amount":4500,"remove_region":true,"call_for_price":false,' +
        '"expected":{"shop_amount":null,"region_amount":null,"card_amount":null,"call_for_price":true}}',
    ]);
  });

  it("sends the prices it was made from; a 409 from the server is a conflict (issue 2377)", async () => {
    const fake = api({ post: { "shop-price": fail(409) } });
    expect(await saveRow(row(), { amount: 5200 }, fake)).toMatchObject({ reason: "conflict" });
    expect(fake.calls.at(-1)).toContain('"expected":{"shop_amount":');
  });

  it("a 400 on the price is the card rule only when the card price no longer fits", async () => {
    const withCard = row({ card_amount: 6000 });
    const fake = api({ get: withCard.pricing, post: { "shop-price": fail(400) } });
    expect(await saveRow(withCard, { amount: 3000 }, fake)).toMatchObject({ reason: "card" });
    expect(await saveRow(withCard, { amount: 5000 }, fake)).toMatchObject({ reason: "invalid" });
    const noCard = api({ post: { "shop-price": fail(400) } });
    expect(await saveRow(row(), { amount: 3000 }, noCard)).toMatchObject({ reason: "invalid" });
    // A card price sent with it and refused: the card rule too.
    expect(await saveRow(withCard, { amount: 3000, card: 3600 }, fake)).toMatchObject({
      reason: "card",
    });
  });

  it("below the minimum margin: its own reason, and the Owner's reason is sent (issue 2435)", async () => {
    for (const code of ["below_margin", "needs_cost_view"] as const) {
      const refused = () => {
        throw new ApiError(409, null, code);
      };
      const fake = api({ post: { "shop-price": refused } });
      expect(await saveRow(row(), { amount: 3000 }, fake)).toMatchObject({ reason: code });
      expect(fake.calls.at(-1)).not.toContain("below_margin_reason");
    }
    const fake = api({ post: { "shop-price": () => pricing() } });
    expect(await saveRow(row(), { amount: 3000 }, fake, "Old stock")).toMatchObject({ ok: true });
    expect(fake.calls.at(-1)).toContain('"below_margin_reason":"Old stock"');
  });

  it("a refused read writes nothing", async () => {
    const fake = {
      calls: [] as string[],
      get: fail(403),
      post: async () => pricing(),
    };
    expect(await saveRow(row(), { amount: 5200 }, fake)).toEqual({
      ok: false,
      reason: "forbidden",
      pricing: null,
    });
  });
});
