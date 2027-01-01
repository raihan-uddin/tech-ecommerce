import { describe, expect, it } from "vitest";
import matrix from "../../../packages/permissions/default-matrix.json" with { type: "json" };
import { allowedRoute } from "../src/lib/admin-api.ts";
import {
  brandsNamedIn,
  canCreateProducts,
  categoriesNamedIn,
  CREATE_PATH,
  createdPath,
  EMPTY,
  handleFrom,
  handleOk,
  isStarted,
  MATCH_LIMIT,
  matchPath,
  matchQuery,
  newProductBody,
  newProductErrors,
  namedIn,
  SKU_PAGES,
  skuInUse,
  skuSearchPath,
  skuTaken,
  takaOf,
  type NewProduct,
} from "../src/lib/new-product.ts";
import { MAX_PRICE } from "../src/lib/price.ts";
import { NAME_MAX } from "../src/lib/product.ts";

// Issue 2318: Add product.
const valid: NewProduct = {
  ...EMPTY,
  title: " Dome Camera 4MP ",
  sku: " DC-4MP-02 ",
  brandId: "brand_1",
  categoryId: "pcat_1",
  price: "4500",
};

describe("isStarted", () => {
  it("is false for the empty form and true once anything is typed or picked", () => {
    expect(isStarted(EMPTY)).toBe(false);
    expect(isStarted({ ...EMPTY, title: "D" })).toBe(true);
    expect(isStarted({ ...EMPTY, categoryId: "pcat_1" })).toBe(true);
    expect(isStarted({ ...EMPTY, callForPrice: true })).toBe(true);
  });
});

describe("takaOf", () => {
  it("takes whole taka above 0 only", () => {
    expect(takaOf("4500")).toBe(4500);
    expect(takaOf(" 12 ")).toBe(12);
    expect(takaOf(String(MAX_PRICE))).toBe(100_000_000);
    // Grouping commas, as on the price tile (issue 2400).
    expect(takaOf("4,500")).toBe(4500);
    expect(takaOf("1,18,500")).toBe(118500);
    for (const bad of ["", "0", "-5", "4500.50", ",450", "1e3", "৪৫০০", "abc", "100000001"]) {
      expect(takaOf(bad), bad).toBeNull();
    }
  });
});

describe("newProductErrors", () => {
  it("passes a full form; brand and description may stay empty", () => {
    expect(newProductErrors(valid)).toEqual({});
    expect(newProductErrors({ ...valid, brandId: "", description: "" })).toEqual({});
  });

  it("asks for a name, SKU, category and a whole-taka price", () => {
    expect(newProductErrors(EMPTY)).toEqual({
      title: "required",
      sku: "required",
      categoryId: "required",
      price: "required",
    });
    expect(newProductErrors({ ...valid, title: "  ", sku: " " })).toMatchObject({
      title: "required",
      sku: "required",
    });
    expect(newProductErrors({ ...valid, price: "4500.5" })).toEqual({ price: "not_whole" });
    expect(newProductErrors({ ...valid, price: "0" })).toEqual({ price: "not_whole" });
    expect(newProductErrors({ ...valid, price: "100000001" })).toEqual({ price: "too_high" });
    expect(newProductErrors({ ...valid, price: "10,00,00,001" })).toEqual({ price: "too_high" });
    expect(newProductErrors({ ...valid, price: "18,500" })).toEqual({});
    expect(newProductErrors({ ...valid, title: "x".repeat(NAME_MAX + 1) })).toEqual({
      title: "too_long",
    });
    expect(newProductErrors({ ...valid, sku: "x".repeat(101) })).toEqual({ sku: "too_long" });
  });

  it("needs no price with call for price", () => {
    expect(newProductErrors({ ...valid, price: "", callForPrice: true })).toEqual({});
    expect(newProductErrors({ ...valid, price: "abc", callForPrice: true })).toEqual({});
  });
});

describe("skuTaken", () => {
  it("finds the SKU itself, case ignored, not a SKU that only contains it", () => {
    const rows = [{ skus: ["DC-4MP-01", "DC-4MP-010"] }, { skus: null }, {}];
    expect(skuTaken(rows, " dc-4mp-01 ")).toBe(true);
    expect(skuTaken(rows, "DC-4MP-0")).toBe(false);
    expect(skuTaken([], "DC-4MP-01")).toBe(false);
  });

  it("searches the overview by the SKU, through an allowed path", () => {
    const path = skuSearchPath(" A&B 1 ", 200);
    expect(path).toBe("/admin/products-overview?q=A%26B%201&limit=100&offset=200");
    expect(allowedRoute("GET", path.split("?")[0]!)).not.toBeNull();
  });
});

describe("skuInUse", () => {
  const rows = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => ({ skus: [`DC-${from + i}`] }));

  it("reads every page of the search until the SKU is found", async () => {
    const seen: string[] = [];
    const all = [...rows(250), { skus: ["DC"] }];
    const read = async (path: string) => {
      seen.push(path);
      const offset = Number(new URLSearchParams(path.split("?")[1]).get("offset"));
      return { products: all.slice(offset, offset + 100), count: all.length };
    };
    expect(await skuInUse("dc", read)).toBe(true);
    expect(seen.map((p) => p.split("offset=")[1])).toEqual(["0", "100", "200"]);
  });

  it("stops at the last page, or an empty one", async () => {
    let calls = 0;
    const read = async () => {
      calls += 1;
      return { products: calls === 1 ? rows(100) : [], count: 500 };
    };
    expect(await skuInUse("DC", read)).toBe(false);
    expect(calls).toBe(2);
    expect(await skuInUse("DC", async () => ({ products: rows(3), count: 3 }))).toBe(false);
  });

  it("reads at most SKU_PAGES pages; past them the server decides", async () => {
    let calls = 0;
    const read = async () => {
      calls += 1;
      return { products: rows(100), count: 1_000_000 };
    };
    expect(await skuInUse("DC", read)).toBe(false);
    expect(calls).toBe(SKU_PAGES);
  });
});

describe("newProductBody", () => {
  it("is a draft in the shop's channel: one variant, stock counted, no backorder, the BDT price only", () => {
    expect(newProductBody({ ...valid, description: "Indoor." }, "sc_web")).toEqual({
      title: "Dome Camera 4MP",
      description: "Indoor.",
      status: "draft",
      sales_channels: [{ id: "sc_web" }],
      categories: [{ id: "pcat_1" }],
      options: [{ title: "Default option", values: ["Default option value"] }],
      variants: [
        {
          title: "Default variant",
          sku: "DC-4MP-02",
          options: { "Default option": "Default option value" },
          manage_inventory: true,
          allow_backorder: false,
          prices: [{ currency_code: "bdt", amount: 4500 }],
        },
      ],
      additional_data: { brand_id: "brand_1" },
    });
  });

  it("sends no price with call for price, and no brand or empty description", () => {
    const body = newProductBody(
      { ...valid, brandId: "", description: "  ", callForPrice: true, price: "4500" },
      "sc_web",
    );
    expect(body.variants[0]!.prices).toEqual([]);
    expect(body).not.toHaveProperty("additional_data");
    expect(body).not.toHaveProperty("description");
  });

  it("creates and then opens through allowed paths", () => {
    expect(allowedRoute("POST", CREATE_PATH.split("?")[0]!)).not.toBeNull();
    expect(allowedRoute("GET", "/admin/shop-channel")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/shop-channel")).toBeNull();
    expect(
      allowedRoute("POST", "/admin/variants/variant_01JG3Z8Q4W5E6R7T8Y9W0V1A2C/pricing"),
    ).not.toBeNull();
    expect(createdPath("prod_1")).toBe("/catalogue/products/prod_1?new=1");
  });
});

describe("canCreateProducts", () => {
  it("is Owner, Manager and Developer among the default roles", () => {
    const roles = Object.entries(matrix.roles as Record<string, { permissions: string[] }>)
      .filter(([, role]) => canCreateProducts(role.permissions))
      .map(([key]) => key)
      .sort();
    expect(roles).toEqual(["developer", "manager", "owner"]);
  });

  it("needs both rights", () => {
    expect(canCreateProducts(["catalogue.edit"])).toBe(false);
    expect(canCreateProducts(["prices.edit"])).toBe(false);
    expect(canCreateProducts(["catalogue.edit", "prices.edit"])).toBe(true);
  });
});

describe("already in the shop (issue 2368)", () => {
  it("searches from 3 characters, trimmed, at most 100", () => {
    expect(matchQuery("")).toBeNull();
    expect(matchQuery("  ab  ")).toBeNull();
    expect(matchQuery(" abc ")).toBe("abc");
    expect(matchQuery(`abc${" ".repeat(97)}yz`)).toBe("abc");
    expect(matchQuery("a".repeat(120))).toBe("a".repeat(100));
  });

  it("asks the overview for a few products through an allowed path", () => {
    const path = matchPath("Dome 4MP & co");
    expect(path).toBe(
      `/admin/products-overview?tab=all&q=Dome%204MP%20%26%20co&limit=${MATCH_LIMIT}`,
    );
    expect(MATCH_LIMIT).toBe(5);
    expect(allowedRoute("GET", path.split("?")[0]!)).not.toBeNull();
  });
});

// Issue 2360, slice 4: suggestions from the name, and the page address.
describe("New product suggestions", () => {
  it("makes a page address from the name", () => {
    expect(handleFrom(" Dome Camera 4MP IR ")).toBe("dome-camera-4mp-ir");
    expect(handleFrom("TP-Link Archer AX55 (AX3000)")).toBe("tp-link-archer-ax55-ax3000");
    // Medusa's toHandle, letter for letter: what the shop makes when no address is typed.
    expect(handleFrom("Café 2K")).toBe("café-2k");
    expect(handleFrom("ডোম ক্যামেরা")).toBe("ডম-কযমর");
    expect(handleFrom("Straße_Cam")).toBe("strasse-cam");
    expect(handleFrom("!!!")).toBe("");
  });

  it("checks a typed address by the shop's rule, and only when one is typed", () => {
    for (const ok of ["dome-4mp", "café-2k", "ডম-কযমর", "4mp"]) expect(handleOk(ok), ok).toBe(true);
    for (const bad of ["Dome-4mp", "dome 4mp", "-dome", "dome-", "dome--4mp", "dome/4mp"]) {
      expect(handleOk(bad), bad).toBe(false);
    }
    expect(newProductErrors({ ...valid, handle: "Dome 4MP" })).toEqual({ handle: "bad" });
    expect(newProductErrors({ ...valid, handle: "" })).toEqual({});
  });

  it("sends the address only when one is typed", () => {
    expect(newProductBody(valid, "sc_1")).not.toHaveProperty("handle");
    expect(newProductBody({ ...valid, handle: " dome-4mp " }, "sc_1")).toMatchObject({
      handle: "dome-4mp",
    });
  });

  it("finds a name's words in the title, plural or not", () => {
    expect(namedIn("Acme Vision", "Acme Vision Dome 4MP")).toBe(true);
    expect(namedIn("Cameras", "Dome Camera 4MP")).toBe(true);
    expect(namedIn("Acme Vision", "Acme Dome")).toBe(false);
    expect(namedIn("", "Acme")).toBe(false);
  });

  it("suggests brands and categories named in the title, the most specific first", () => {
    const brands = [
      { id: "a", name: "Acme" },
      { id: "av", name: "Acme Vision" },
      { id: "b", name: "Bolt" },
    ];
    expect(brandsNamedIn("Acme Vision Dome 4MP", brands)).toEqual(["av", "a"]);
    expect(brandsNamedIn("Dome 4MP", brands)).toEqual([]);
    const cats = [
      { id: "s", label: "Security" },
      { id: "c", label: "Security › Cameras" },
      { id: "d", label: "Security › Cameras › Dome" },
      { id: "n", label: "Networking" },
    ];
    expect(categoriesNamedIn("Acme Dome Camera 4MP", cats)).toEqual(["d", "c"]);
  });
});
