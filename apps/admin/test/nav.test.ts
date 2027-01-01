import { describe, expect, it } from "vitest";
import { currentItem, paletteEntries, siteEditorHref, visibleRail } from "../src/lib/nav.ts";

describe("visibleRail", () => {
  it("hides a rail item whose menu path is blocked", () => {
    const labels = visibleRail(["/orders", "/settings/store"]).map((item) => item.label);
    expect(labels).not.toContain("Orders");
    expect(labels).not.toContain("Settings");
    expect(labels).toContain("Home");
    expect(labels).toContain("Catalogue");
  });

  it("keeps every item when nothing is hidden", () => {
    // Prices and Promotions need rights; the others only their menu.
    expect(visibleRail([])).toHaveLength(10);
  });

  it("shows Prices only with prices.view and catalogue.view, under the Catalogue menu (issue 2319)", () => {
    const labels = (hidden: string[], rights: string[]) =>
      visibleRail(hidden, rights).map((item) => item.label);
    const both = ["prices.view", "catalogue.view"];
    expect(labels([], [])).not.toContain("Prices");
    expect(labels([], ["prices.view"])).not.toContain("Prices");
    expect(labels([], ["catalogue.view"])).not.toContain("Prices");
    expect(labels([], both)).toContain("Prices");
    expect(labels(["/products"], both)).not.toContain("Prices");
  });
});

describe("Promotions (issue 2391)", () => {
  const SEES = ["prices.view", "cost.view"];
  it("follows the price-lists menu and needs prices.view with cost.view; coupons are a tab", () => {
    const labels = (hidden: string[], rights = SEES) =>
      visibleRail(hidden, rights).map((item) => item.label);
    // Medusa's own promotions menu is Owner only: it no longer hides the item.
    expect(labels(["/promotions"])).toContain("Promotions");
    expect(labels(["/price-lists"])).not.toContain("Promotions");
    // Campaigns need cost.view too, as on the API.
    expect(labels([], ["prices.view"])).not.toContain("Promotions");
    expect(currentItem(visibleRail([], SEES), "/promotions/campaigns/new")).toBe("promotions");
  });

  it("offers a new campaign in ⌘K with prices.edit, flash deals with prices.view", () => {
    const ids = (rights: string[]) =>
      paletteEntries(visibleRail([], rights), rights).map((e) => e.id);
    expect(ids(SEES)).toContain("flash-deals");
    expect(ids(SEES)).not.toContain("new-campaign");
    expect(ids([...SEES, "prices.edit"])).toContain("new-campaign");
    expect(ids(["prices.view", "prices.edit"])).not.toContain("new-campaign");
    expect(
      paletteEntries(visibleRail(["/price-lists"], [...SEES, "prices.edit"]), [
        ...SEES,
        "prices.edit",
      ]).map((e) => e.id),
    ).not.toContain("new-campaign");
  });
});

describe("currentItem", () => {
  it("marks the item that matches the address most closely", () => {
    const items = visibleRail([], ["prices.view", "catalogue.view"]);
    expect(currentItem(items, "/catalogue/prices")).toBe("prices");
    expect(currentItem(items, "/catalogue/products/prod_1")).toBe("catalogue");
    expect(currentItem(items, "/catalogue")).toBe("catalogue");
    expect(currentItem(items, "/")).toBe("home");
    expect(currentItem(items, "/catalogue-x")).toBeNull();
  });
});

describe("siteEditorHref", () => {
  it("points at the CMS on the admin address and rejects a bad host", () => {
    expect(siteEditorHref("shop.example")).toBe("https://admin.shop.example/cms");
    expect(siteEditorHref("shop.example/cms")).toBeNull();
    expect(siteEditorHref("")).toBeNull();
  });
});

describe("paletteEntries", () => {
  const ids = (perms: string[], hidden: string[] = []) =>
    paletteEntries(visibleRail(hidden), perms).map((e) => e.id);

  it("offers the visible rail and the actions the rights allow", () => {
    const all = ids(["catalogue.view", "catalogue.edit", "prices.edit", "stock.view"]);
    expect(all).toContain("orders");
    expect(all).toEqual(
      expect.arrayContaining(["products", "new-product", "no-price", "drafts", "out-of-stock"]),
    );
  });

  it("leaves out what a right or a hidden menu does not allow", () => {
    const viewer = ids(["catalogue.view"]);
    expect(viewer).toContain("products");
    expect(viewer).not.toContain("new-product");
    expect(viewer).not.toContain("out-of-stock");
    expect(ids([])).not.toContain("products");
    expect(ids(["catalogue.view"], ["/products"])).not.toContain("products");
    expect(ids([], ["/orders"])).not.toContain("orders");
  });
});
