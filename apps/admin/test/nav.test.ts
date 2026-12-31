import { describe, expect, it } from "vitest";
import { currentItem, siteEditorHref, visibleRail } from "../src/lib/nav.ts";

describe("visibleRail", () => {
  it("hides a rail item whose menu path is blocked", () => {
    const labels = visibleRail(["/orders", "/settings/store"]).map((item) => item.label);
    expect(labels).not.toContain("Orders");
    expect(labels).not.toContain("Settings");
    expect(labels).toContain("Home");
    expect(labels).toContain("Catalogue");
  });

  it("keeps every item when nothing is hidden", () => {
    expect(visibleRail([])).toHaveLength(11);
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
