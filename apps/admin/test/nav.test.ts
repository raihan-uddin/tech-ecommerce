import { describe, expect, it } from "vitest";
import {
  currentItem,
  oldAdminPage,
  paletteEntries,
  siteEditorHref,
  cmsOn,
  withContent,
  visibleRail,
  withFallbacks,
} from "../src/lib/nav.ts";

describe("visibleRail", () => {
  it("hides a rail item whose menu path is blocked", () => {
    const labels = visibleRail(["/order-queue", "/settings/store"]).map((item) => item.label);
    expect(labels).not.toContain("Orders");
    expect(labels).not.toContain("Settings");
    expect(labels).toContain("Home");
    expect(labels).toContain("Catalogue");
  });

  it("hides Apps and Orders with the old-admin page they open (issue 384 review)", () => {
    const labels = (hidden: string[]) => visibleRail(hidden).map((item) => item.label);
    expect(labels(["/settings/business"])).not.toContain("Apps");
    expect(labels(["/settings/business"])).toContain("Settings");
    expect(labels(["/order-queue"])).not.toContain("Orders");
    expect(labels([])).toEqual(expect.arrayContaining(["Apps", "Orders"]));
  });

  it("keeps every item when nothing is hidden", () => {
    // Prices, Promotions and Insights need rights; the others only their menu.
    expect(visibleRail([])).toHaveLength(9);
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

  it("shows Insights only with reports.view (issue 452)", () => {
    const labels = (rights: string[]) => visibleRail([], rights).map((item) => item.label);
    expect(labels([])).not.toContain("Insights");
    expect(labels(["reports.view"])).toContain("Insights");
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

describe("Reviews & Q&A (issue 427)", () => {
  it("is in the rail for a role that moderates, and follows the old admin's menu", () => {
    const ids = (hidden: string[], rights: string[]) =>
      visibleRail(hidden, rights).map((item) => item.id);
    expect(ids([], ["reviews.moderate"])).toContain("reviews");
    expect(ids([], ["content.publish", "customers.view"])).not.toContain("reviews");
    expect(ids(["/reviews"], ["reviews.moderate"])).not.toContain("reviews");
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

describe("Content (CMS) in the rail (issue 590)", () => {
  it("reads the CMS as on only when COMPOSE_PROFILES names cms", () => {
    expect(cmsOn("storefront,cms,admin")).toBe(true);
    expect(cmsOn(" cms ")).toBe(true);
    for (const off of [undefined, "", "storefront,admin", "cmsx", "storefront,xcms", "cms-old"]) {
      expect(cmsOn(off), String(off)).toBe(false);
    }
  });

  it("adds the link after Site editor, only with the CMS on, a valid host and content.view", () => {
    const rail = visibleRail([], ["content.view"]);
    const ids = (items: { id: string }[]) => items.map((i) => i.id);
    const on = withContent(rail, "shop.example", true, ["content.view"]);
    const at = ids(on).indexOf("site-editor");
    expect(on[at + 1]).toEqual({
      id: "content",
      label: "Content (CMS)",
      href: "https://admin.shop.example/cms",
      external: true,
    });
    // Site editor keeps its own page.
    expect(on[at]!.href).toBe("/site-editor");
    expect(ids(withContent(rail, "shop.example", false, ["content.view"]))).toEqual(ids(rail));
    expect(ids(withContent(rail, "shop.example", true, ["orders.view"]))).toEqual(ids(rail));
    expect(ids(withContent(rail, "shop.example/x", true, ["content.view"]))).toEqual(ids(rail));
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
    expect(viewer).toEqual(expect.arrayContaining(["products", "brands", "categories"]));
    expect(viewer).not.toContain("new-product");
    expect(viewer).not.toContain("out-of-stock");
    expect(ids([])).not.toContain("products");
    expect(ids([])).not.toContain("brands");
    expect(ids([])).not.toContain("categories");
    expect(ids(["catalogue.view"], ["/products"])).not.toContain("products");
    expect(ids([], ["/order-queue"])).not.toContain("orders");
    const parcels = ["shipments", "courier-performance"];
    expect(ids(["orders.view"])).toEqual(expect.arrayContaining(parcels));
    for (const id of parcels) {
      expect(ids([])).not.toContain(id);
      expect(ids(["orders.view"], ["/order-queue"])).not.toContain(id);
    }
  });
});

describe("fallback links to the old admin (issue 384)", () => {
  it("builds the Medusa admin address on admin.<domain>, or null for a bad host", () => {
    expect(oldAdminPage("shop.example", "/orders")).toBe("https://admin.shop.example/app/orders");
    for (const host of ["", "shop.example/x", "Shop.example", "shop..example", "a b"]) {
      expect(oldAdminPage(host, "/orders"), host).toBeNull();
    }
  });

  it("points every place without a screen here at its old-admin page, in a new tab", () => {
    const items = withFallbacks(
      visibleRail([], ["prices.view", "catalogue.view", "reports.view"]),
      "shop.example",
    );
    const links = Object.fromEntries(items.map((i) => [i.id, i.oldAdmin ? i.href : null]));
    expect(links).toEqual({
      home: null,
      orders: null,
      catalogue: null,
      prices: null,
      // No old-admin page: their own page says they come later.
      automations: null,
      "site-editor": null,
      seo: "https://admin.shop.example/app/seo",
      customers: null,
      insights: null,
      // Its own screen now (issue 576).
      apps: null,
      settings: "https://admin.shop.example/app/settings",
    });
    expect(items.filter((i) => i.oldAdmin).every((i) => i.external)).toBe(true);
  });

  it("keeps the places' own pages without a valid host", () => {
    const items = withFallbacks(visibleRail([]), "");
    expect(items.some((i) => i.oldAdmin || i.external)).toBe(false);
    expect(items.find((i) => i.id === "settings")?.href).toBe("/settings");
  });

  it("marks them in ⌘K as the old admin", () => {
    const entries = paletteEntries(withFallbacks(visibleRail([]), "shop.example"), []);
    expect(entries.find((e) => e.id === "settings")).toMatchObject({
      href: "https://admin.shop.example/app/settings",
      external: true,
      section: "Old admin",
    });
    expect(entries.find((e) => e.id === "home")?.section).toBeUndefined();
  });
});
