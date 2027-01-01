import { describe, expect, it } from "vitest";
import { allowedRoute, refuse } from "../src/lib/admin-api.ts";
import {
  DEFAULTS,
  batchBody,
  brandListPath,
  brandOptions,
  categoryTree,
  isFiltered,
  needChips,
  overviewPath,
  parseParams,
  priceCell,
  statusOf,
  stepRow,
  stockPillOf,
  tabShown,
  stockCell,
  toSearch,
  toggleNeed,
  type OverviewRow,
  publishGaps,
  workOf,
  NEEDS,
} from "../src/lib/products-list.ts";

const row: OverviewRow = {
  id: "prod_1",
  title: "Camera",
  status: "published",
  thumbnail: null,
  skus: ["TN-1"],
  brand_id: null,
  content_status: "unique",
  no_price: false,
};

const parse = (qs: string, stock = true) => parseParams(new URLSearchParams(qs), stock);

describe("the list's paths through the pass-through (issue 382)", () => {
  it("allows the overview, brands and categories lists (POST: issue 2360's pickers)", () => {
    for (const path of ["/admin/products-overview", "/admin/brands", "/admin/product-categories"]) {
      expect(allowedRoute("GET", path), path).not.toBeNull();
      expect(
        allowedRoute("POST", path === "/admin/products-overview" ? path : `${path}/x`),
      ).toBeNull();
    }
    // The overview's query passes as it is; the API checks it.
    const search = `?${overviewPath({ ...DEFAULTS, q: "dahua", brand: "brand_1" }).split("?")[1]}`;
    expect(
      refuse({
        method: "GET",
        path: "/admin/products-overview",
        search,
        site: "same-origin",
        contentType: null,
        contentLength: null,
      }),
    ).toBeNull();
    expect(
      allowedRoute("GET", "/admin/product-categories/pcat_01JG3Z8Q4W5E6R7T8Y9W0V1A2B"),
    ).toBeNull();
    // One brand is read by its id, for the Brand filter's name (issue 2339); never changed here.
    const one = "/admin/brands/brand_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";
    expect(allowedRoute("GET", one)).not.toBeNull();
    expect(allowedRoute("POST", one)).toBeNull();
    expect(allowedRoute("DELETE", one)).toBeNull();
    expect(allowedRoute("GET", "/admin/brands/brand_1")).toBeNull();
    expect(allowedRoute("GET", `${one}/content`)).toBeNull();
  });
});

describe("the Brand filter (issue 2339)", () => {
  const a = { id: "brand_a", name: "Acme" };
  const b = { id: "brand_b", name: "Bolt" };
  it("searches the brands on the server, a page at a time", () => {
    expect(brandListPath("")).toBe("/admin/brands?limit=50");
    expect(brandListPath("  hik vision ")).toBe("/admin/brands?limit=50&q=hik+vision");
    expect(brandListPath("x".repeat(150))).toBe(`/admin/brands?limit=50&q=${"x".repeat(100)}`);
  });
  it("keeps the chosen brand among the options when the page does not hold it", () => {
    expect(brandOptions([a], b)).toEqual([
      { value: "brand_b", label: "Bolt" },
      { value: "brand_a", label: "Acme" },
    ]);
    expect(brandOptions([a, b], b).map((o) => o.value)).toEqual(["brand_a", "brand_b"]);
    expect(brandOptions([a], null)).toEqual([{ value: "brand_a", label: "Acme" }]);
  });
});

describe("parseParams / toSearch", () => {
  it("reads every filter, tab, search and page, and writes them back", () => {
    const qs =
      "tab=draft&q=dahua&brand=brand_1&category=pcat_1&subcats=no&stock=low&needs=no_price%2Cnoindex&page=3";
    const p = parse(qs);
    expect(p).toEqual({
      tab: "draft",
      q: "dahua",
      brand: "brand_1",
      category: "pcat_1",
      subcats: false,
      stock: "low",
      needs: ["no_price", "noindex"],
      page: 3,
    });
    expect(toSearch(p)).toBe(qs);
    expect(toSearch(DEFAULTS)).toBe("");
  });

  it("drops what it does not know", () => {
    expect(
      parse("tab=nope&brand=a.b&category=../x&stock=lots&page=-2&noprice=yes&needs=draft,x"),
    ).toEqual(DEFAULTS);
    expect(parse("page=1.5").page).toBe(1);
    expect(parse(`q=${"a".repeat(150)}`).q).toHaveLength(100);
  });

  it("falls back to All without stock.view: a shared stock link is no error page", () => {
    expect(parse("tab=low_stock&stock=out", false)).toMatchObject({ tab: "all", stock: "" });
    expect(parse("stock=in", false).stock).toBe("");
    expect(parse("tab=missing_seo", false).tab).toBe("missing_seo");
  });

  it("writes subcats=no only with a category", () => {
    expect(toSearch({ ...DEFAULTS, subcats: false })).toBe("");
  });

  it("counts the search and the filters as filtered, not the tab", () => {
    expect(isFiltered({ ...DEFAULTS, tab: "draft", page: 2 })).toBe(false);
    expect(isFiltered({ ...DEFAULTS, needs: ["needs_photo"] })).toBe(true);
  });
});

describe("Needs work chips (issue 2367)", () => {
  it("keeps them in a fixed order in the URL, and reads the older noprice=1", () => {
    const p = parse("needs=distributor_copy,no_price,no_price");
    expect(p.needs).toEqual(["no_price", "distributor_copy"]);
    expect(toSearch(p)).toBe("needs=no_price%2Cdistributor_copy");
    expect(parse("noprice=1").needs).toEqual(["no_price"]);
    expect(parse("noprice=1&needs=noindex").needs).toEqual(["no_price", "noindex"]);
  });

  it("switches one on or off", () => {
    expect(toggleNeed([], "noindex")).toEqual(["noindex"]);
    expect(toggleNeed(["noindex"], "no_price")).toEqual(["no_price", "noindex"]);
    expect(toggleNeed(["no_price", "noindex"], "no_price")).toEqual(["noindex"]);
  });

  it("draws only the chips the overview counts, with their counts", () => {
    expect(needChips({ all: 9, no_price: 2, needs_photo: 0, draft: 1 })).toEqual([
      { need: "no_price", count: 2 },
      { need: "needs_photo", count: 0 },
    ]);
    expect(needChips({})).toEqual([]);
  });
});

describe("In stock (issue 2353)", () => {
  it("is a Stock filter option, asked as in_stock", () => {
    const p = parse("stock=in");
    expect(p.stock).toBe("in");
    expect(toSearch(p)).toBe("stock=in");
    expect(new URL(overviewPath(p), "http://x").searchParams.get("also")).toBe("in_stock");
  });
});

describe("overviewPath", () => {
  it("asks the overview for 50 a page with the filters as it names them", () => {
    const path = overviewPath({
      ...DEFAULTS,
      tab: "published",
      q: "nvr 8",
      brand: "brand_1",
      category: "pcat_1",
      subcats: false,
      stock: "not_counted",
      needs: ["no_price", "needs_photo"],
      page: 3,
    });
    const [base, qs] = path.split("?");
    expect(base).toBe("/admin/products-overview");
    expect(Object.fromEntries(new URLSearchParams(qs))).toEqual({
      tab: "published",
      limit: "50",
      offset: "100",
      q: "nvr 8",
      brand: "brand_1",
      category: "pcat_1",
      subcats: "no",
      also: "stock_not_counted,no_price,needs_photo",
    });
    expect(overviewPath(DEFAULTS)).toBe("/admin/products-overview?tab=all&limit=50&offset=0");
  });
});

describe("priceCell", () => {
  it("shows taka with Latin digits and BD grouping", () => {
    expect(priceCell({ ...row, price: 118500 })).toEqual({ text: "৳1,18,500", tone: "normal" });
  });
  it("says From when variants differ", () => {
    expect(priceCell({ ...row, price: 32900, price_varies: true }).text).toBe("From ৳32,900");
  });
  it("says Call for price, or No price in red", () => {
    expect(priceCell({ ...row, price: null, call_for_price: true })).toEqual({
      text: "Call for price",
      tone: "muted",
    });
    expect(priceCell({ ...row, price: null })).toEqual({ text: "No price", tone: "danger" });
  });
});

describe("stockCell", () => {
  const at = (name: string, units: number, sells = true) => ({
    location_id: `sloc_${name}`,
    name,
    units,
    sells,
  });
  it("shows the total and each place that holds units, as A04", () => {
    expect(
      stockCell({
        ...row,
        stock_total: 42,
        stock_by_location: [at("Agargaon", 8), at("WH", 31), at("Empty", 0)],
      }),
    ).toBe("42 · Agargaon 8 · WH 31");
  });
  it("shows only the total for one place", () => {
    expect(stockCell({ ...row, stock_total: 1200, stock_by_location: [at("WH", 1200)] })).toBe(
      "1,200",
    );
  });
  it("names a place the shop does not sell from", () => {
    expect(
      stockCell({
        ...row,
        stock_total: 5,
        stock_by_location: [at("Shop", 5), at("Repair", 2, false)],
      }),
    ).toBe("5 · Shop 5 · Repair 2 (not for sale)");
  });
  it("says Not counted when stock is not counted", () => {
    expect(stockCell({ ...row, stock_total: null, stock_by_location: null })).toBe("Not counted");
  });
});

describe("statusOf and stockPillOf (issue 2400: publishing and stock apart)", () => {
  it("Status is publishing only", () => {
    expect(statusOf({ ...row, status: "draft", stock_state: "out" })).toBe("draft");
    expect(statusOf({ ...row, stock_state: "out" })).toBe("active");
    expect(statusOf(row)).toBe("active");
    expect(statusOf({ ...row, status: "proposed" })).toBe("other");
  });
  it("the stock pill is low or out, else none", () => {
    expect(stockPillOf({ ...row, status: "draft", stock_state: "out" })).toBe("out");
    expect(stockPillOf({ ...row, stock_state: "low" })).toBe("low");
    expect(stockPillOf({ ...row, stock_state: "in" })).toBeNull();
    expect(stockPillOf(row)).toBeNull();
  });
});

describe("tabShown (issue 2400)", () => {
  it("hides Missing SEO when it holds every product, unless it is open", () => {
    expect(tabShown("missing_seo", { all: 1177, missing_seo: 1177 }, "all")).toBe(false);
    expect(tabShown("missing_seo", { all: 1177, missing_seo: 1177 }, "missing_seo")).toBe(true);
    expect(tabShown("missing_seo", { all: 60, missing_seo: 2 }, "all")).toBe(true);
    expect(tabShown("missing_seo", { all: 0, missing_seo: 0 }, "all")).toBe(true);
    expect(tabShown("draft", { all: 5, draft: 5 }, "all")).toBe(true);
  });
});

describe("categoryTree", () => {
  it("lists categories under their parents, by name, with depth", () => {
    const tree = categoryTree([
      { id: "c3", name: "IP cameras", parent_category_id: "c1" },
      { id: "c1", name: "Cameras", parent_category_id: null },
      { id: "c2", name: "Analog", parent_category_id: "c1" },
      { id: "c4", name: "Alarms", parent_category_id: null },
      { id: "c5", name: "Orphan", parent_category_id: "gone" },
    ]);
    expect(tree.map((c) => `${c.depth}:${c.name}`)).toEqual([
      "0:Alarms",
      "0:Cameras",
      "1:Analog",
      "1:IP cameras",
      "0:Orphan",
    ]);
  });
});

describe("B · Modern list (issue 2360, slice 3)", () => {
  it("j and k move one row and stop at the ends; the first press lands on the first row", () => {
    expect(stepRow(-1, "j", 3)).toBe(0);
    expect(stepRow(-1, "k", 3)).toBe(0);
    expect(stepRow(0, "j", 3)).toBe(1);
    expect(stepRow(2, "j", 3)).toBe(2);
    expect(stepRow(1, "k", 3)).toBe(0);
    expect(stepRow(0, "k", 3)).toBe(0);
    expect(stepRow(-1, "j", 0)).toBe(-1);
  });

  it("the bulk bar sends only each product's id and status", () => {
    expect(batchBody(["prod_a", "prod_b"], "draft")).toEqual({
      update: [
        { id: "prod_a", status: "draft" },
        { id: "prod_b", status: "draft" },
      ],
    });
  });
});

describe("publishGaps (bulk Publish asks first)", () => {
  it("counts each gap over the drafts about to go live", () => {
    const draft = { ...row, status: "draft" };
    expect(
      publishGaps([
        { ...draft, id: "a", no_price: true, no_category: true },
        { ...draft, id: "b", no_price: true },
        { ...draft, id: "c", no_price: false },
        // Already live: publishing changes nothing for it.
        { ...row, id: "d", status: "published", no_price: true },
      ]),
    ).toEqual([
      { gap: "no_price", count: 2 },
      { gap: "no_category", count: 1 },
    ]);
  });

  it("is empty when nothing is missing", () => {
    expect(publishGaps([{ ...row, status: "draft", no_price: false }])).toEqual([]);
  });
});

describe("workOf (issue 2370): one product by the chips' own flags", () => {
  it("names every chip whose filter the product is in, and stock that is not counted", () => {
    const all = {
      ...row,
      no_price: true,
      no_category: true,
      needs_photo: true,
      missing_content: true,
      needs_check: true,
      possible_duplicates: true,
      noindex: true,
      content_status: "distributor_copy" as const,
      stock_not_counted: true,
    };
    expect(workOf(all)).toEqual([...NEEDS, "stock_not_counted"]);
  });

  it("is empty for a product with nothing to fix, and null when its row was not found", () => {
    expect(workOf(row)).toEqual([]);
    expect(workOf(undefined)).toBeNull();
  });
});
