import { describe, expect, it } from "vitest";
import { isProductId } from "../src/lib/admin-api.ts";
import {
  basicsChanges,
  basicsErrors,
  categoryOptions,
  DESCRIPTION_MAX,
  firstWord,
  gapsOf,
  livePageHref,
  matches,
  NAME_MAX,
  nameInTitle,
  oldAdminHref,
  productPath,
  skusOf,
  statusOf,
  suggestedCategories,
  withExpected,
  type Product,
} from "../src/lib/product.ts";

const saved = { title: "Camera", description: "Text", handle: "camera" };

describe("isProductId", () => {
  it("takes a product id only, as the pass-through does", () => {
    expect(isProductId("prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B")).toBe(true);
    expect(isProductId("variant_01JG3Z8Q4W5E6R7T8Y9W0V1A2B")).toBe(false);
    expect(isProductId("prod_1")).toBe(false);
    expect(isProductId("prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B/../x")).toBe(false);
  });
});

describe("basicsErrors", () => {
  it("refuses an empty name and address, also spaces only", () => {
    expect(basicsErrors({ ...saved, title: "  ", handle: "" })).toEqual({
      title: "required",
      handle: "required",
    });
  });

  it("applies the shared text limits, counting characters as a reader sees them", () => {
    expect(basicsErrors({ ...saved, title: "x".repeat(NAME_MAX) })).toEqual({});
    expect(basicsErrors({ ...saved, title: "x".repeat(NAME_MAX + 1) }).title).toBe("too_long");
    // A Bangla conjunct is one character.
    expect(basicsErrors({ ...saved, title: "ক্ষ".repeat(NAME_MAX) })).toEqual({});
    expect(basicsErrors({ ...saved, description: "x".repeat(DESCRIPTION_MAX + 1) })).toEqual({
      description: "too_long",
    });
    expect(basicsErrors({ ...saved, description: "" })).toEqual({});
  });
});

describe("basicsChanges", () => {
  it("sends only what changed, so a content role never sends the address", () => {
    expect(basicsChanges(saved, saved)).toEqual({});
    expect(basicsChanges(saved, { ...saved, title: " New " })).toEqual({ title: "New" });
    expect(basicsChanges(saved, { ...saved, description: "" })).toEqual({ description: "" });
    expect(basicsChanges(saved, { ...saved, handle: "camera-2 " })).toEqual({
      handle: "camera-2",
    });
  });
});

describe("gapsOf", () => {
  it("names the overview's flags that are set, in a fixed order", () => {
    // Not found is unknown, never "nothing missing".
    expect(gapsOf(undefined)).toBeNull();
    expect(gapsOf({ no_price: false, no_category: false, stock_not_counted: false })).toEqual([]);
    expect(gapsOf({ stock_not_counted: true, no_price: true })).toEqual([
      "no_price",
      "stock_not_counted",
    ]);
    // Issue 2318: Publish also names a missing photo.
    expect(gapsOf({ needs_photo: true, no_category: true })).toEqual([
      "no_category",
      "needs_photo",
    ]);
  });
});

describe("categoryOptions", () => {
  it("labels each category with its parents and sorts by that", () => {
    const options = categoryOptions([
      { id: "c", name: "Dome", parent_category_id: "b" },
      { id: "a", name: "Security", parent_category_id: null },
      { id: "b", name: "Cameras", parent_category_id: "a" },
      { id: "d", name: "Cables", parent_category_id: null },
    ]);
    expect(options).toEqual([
      { id: "d", label: "Cables" },
      { id: "a", label: "Security" },
      { id: "b", label: "Security › Cameras" },
      { id: "c", label: "Security › Cameras › Dome" },
    ]);
  });

  it("stops at a loop or a missing parent", () => {
    expect(
      categoryOptions([
        { id: "a", name: "A", parent_category_id: "b" },
        { id: "b", name: "B", parent_category_id: "a" },
        { id: "c", name: "C", parent_category_id: "gone" },
      ]).map((o) => o.label),
    ).toEqual(["A › B", "B › A", "C"]);
  });
});

describe("matches", () => {
  it("needs every word typed, any case", () => {
    expect(matches("Security › Cameras › Dome", "cam dome")).toBe(true);
    expect(matches("Security › Cameras", "dome")).toBe(false);
    expect(matches("Anything", "  ")).toBe(true);
  });
});

describe("links", () => {
  it("opens the live page and the old admin on the installation's own host", () => {
    expect(livePageHref("shop.example", "ip camera")).toBe("https://shop.example/ip%20camera");
    expect(oldAdminHref("shop.example", "prod_1")).toBe(
      "https://admin.shop.example/app/products/prod_1",
    );
    expect(livePageHref("", "x")).toBeNull();
    expect(oldAdminHref("evil.example/x", "prod_1")).toBeNull();
    expect(livePageHref("a..b", "x")).toBeNull();
  });
});

describe("product read", () => {
  it("asks for the fields it shows, and lists SKUs that are set", () => {
    expect(productPath("prod_1", "id,updated_at")).toBe(
      "/admin/products/prod_1?fields=id%2Cupdated_at",
    );
    const product = {
      variants: [
        { id: "v1", sku: "A" },
        { id: "v2", sku: null },
      ],
    } as Product;
    expect(skusOf(product)).toEqual(["A"]);
  });
});

describe("withExpected", () => {
  it("adds the version to additional_data, beside the brand", () => {
    const at = "2026-12-30T10:00:00.000Z";
    expect(withExpected({ title: "A" }, at)).toEqual({
      title: "A",
      additional_data: { expected_updated_at: at },
    });
    expect(withExpected({ additional_data: { brand_id: null } }, at)).toEqual({
      additional_data: { brand_id: null, expected_updated_at: at },
    });
  });
});

describe("statusOf", () => {
  it("treats every status but published as a draft", () => {
    expect(statusOf("published")).toBe("published");
    for (const s of ["draft", "proposed", "rejected", ""]) expect(statusOf(s)).toBe("draft");
  });
});

describe("suggestions from the name", () => {
  it("finds a brand or category named in the product's name, plurals and case aside", () => {
    expect(nameInTitle("Acme Vision", "ACME VISION Dome Camera 4MP")).toBe(true);
    expect(nameInTitle("Cameras", "Dome Camera 4MP")).toBe(true);
    expect(nameInTitle("Acme Vision", "Acme Dome")).toBe(false);
    expect(nameInTitle("", "Anything")).toBe(false);
    expect(nameInTitle("ক্যামেরা", "ডোম ক্যামেরা")).toBe(true);
  });

  it("searches brands by the first word", () => {
    expect(firstWord("  Acme Vision Dome ")).toBe("Acme");
    expect(firstWord("")).toBe("");
    // A product read without its title (a partial answer) must not break the screen.
    expect(firstWord(undefined)).toBe("");
    expect(nameInTitle("Acme", null)).toBe(false);
  });

  it("suggests the deepest categories named in the name", () => {
    const options = [
      { id: "a", label: "Security" },
      { id: "b", label: "Security › Cameras" },
      { id: "c", label: "Security › Cameras › Dome" },
      { id: "d", label: "Networking" },
    ];
    expect(suggestedCategories("Dome Camera 4MP", options)).toEqual(["c", "b"]);
    expect(suggestedCategories("Dome Camera 4MP", options, 1)).toEqual(["c"]);
  });
});
