import { beforeEach, describe, expect, it, vi } from "vitest";

// loadStock's page loop asks the API through adminFetch.
const adminFetch = vi.fn();
vi.mock("../src/lib/admin-fetch.ts", () => ({ adminFetch: (...a: unknown[]) => adminFetch(...a) }));
import { allowedRoute } from "../src/lib/admin-api.ts";
import {
  kindOf,
  loadStock,
  parseQuantity,
  stockSearch,
  stockSummary,
  unread,
  variantStock,
  type StockLocation,
  type StockRow,
} from "../src/lib/stock.ts";

const ITEM = "iitem_01JG3Z8Q4W5E6R7T8Y9W0V1A2D";
const LOC = "sloc_01JG3Z8Q4W5E6R7T8Y9W0V1A2E";

const row = (over: Partial<StockRow>): StockRow => ({
  variant_id: "v1",
  product_id: "p1",
  inventory_item_id: ITEM,
  levels: {},
  available: 0,
  status: "out",
  ...over,
});
const places: StockLocation[] = [
  { id: "a", name: "Showroom", sells: true, editable: true },
  { id: "b", name: "Warehouse", sells: true, editable: false },
  { id: "c", name: "Repairs", sells: false, editable: false },
];

describe("the pass-through allows the stock routes, and no bulk route", () => {
  it("reads stock, creates and changes one level", () => {
    expect(allowedRoute("GET", "/admin/stock-by-location")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/stock-by-location")).toBeNull();
    expect(allowedRoute("POST", `/admin/inventory-items/${ITEM}/location-levels`)).not.toBeNull();
    expect(allowedRoute("GET", `/admin/inventory-items/${ITEM}/location-levels`)).toBeNull();
    expect(
      allowedRoute("POST", `/admin/inventory-items/${ITEM}/location-levels/${LOC}`),
    ).not.toBeNull();
    expect(allowedRoute("POST", `/admin/inventory-items/${ITEM}/location-levels/batch`)).toBeNull();
    expect(allowedRoute("POST", "/admin/inventory-items/location-levels/batch")).toBeNull();
    expect(allowedRoute("POST", `/admin/inventory-items/${ITEM}`)).toBeNull();
  });
});

describe("kindOf", () => {
  it("tells untracked, kits and bundles, no item and one item apart", () => {
    expect(kindOf({ id: "v", sku: null, manage_inventory: false })).toBe("untracked");
    expect(kindOf({ id: "v", sku: null, manage_inventory: true, inventory_items: [] })).toBe(
      "no_item",
    );
    const one = { inventory_item_id: ITEM, required_quantity: 1 };
    expect(kindOf({ id: "v", sku: null, inventory_items: [one] })).toBe("item");
    expect(kindOf({ id: "v", sku: null, inventory_items: [one, one] })).toBe("kit");
    expect(
      kindOf({ id: "v", sku: null, inventory_items: [{ ...one, required_quantity: 2 }] }),
    ).toBe("kit");
  });
});

describe("variantStock and stockSummary", () => {
  it("joins the variants with their rows; only an item has a level to change", () => {
    const [v] = variantStock(
      [
        {
          id: "v1",
          sku: "S1",
          manage_inventory: true,
          inventory_items: [{ inventory_item_id: ITEM }],
        },
      ],
      [row({ levels: { a: { stocked: 5, reserved: 1 } }, available: 4, status: "in" })],
    );
    expect(v).toMatchObject({ kind: "item", itemId: ITEM, available: 4, status: "in" });
  });

  it("counts units that can be sold, at selling locations with stock only", () => {
    const views = variantStock(
      [
        { id: "v1", sku: "S1", inventory_items: [{ inventory_item_id: ITEM }] },
        { id: "v2", sku: "S2", inventory_items: [{ inventory_item_id: ITEM }] },
        { id: "v3", sku: "S3", manage_inventory: false },
      ],
      [
        row({
          levels: { a: { stocked: 3, reserved: 1 }, c: { stocked: 9, reserved: 0 } },
          available: 2,
          status: "low",
        }),
        row({
          variant_id: "v2",
          levels: { b: { stocked: 8, reserved: 0 } },
          available: 8,
          status: "in",
        }),
      ],
    );
    expect(stockSummary(views, places)).toEqual({
      units: 10,
      places: 2,
      state: "in",
      atNoLocation: false,
    });
  });

  it("says when no counted variant is at any location, and is null when none is counted", () => {
    const fresh = variantStock(
      [{ id: "v1", sku: null, inventory_items: [{ inventory_item_id: ITEM }] }],
      [],
    );
    expect(stockSummary(fresh, places)).toMatchObject({
      units: 0,
      state: "out",
      atNoLocation: true,
    });
    const off = variantStock([{ id: "v1", sku: null, manage_inventory: false }], []);
    expect(stockSummary(off, places)).toBeNull();
  });
});

describe("unread", () => {
  it("names counted variants the search did not find, never untracked ones", () => {
    const views = variantStock(
      [
        { id: "v1", sku: "S1", inventory_items: [{ inventory_item_id: ITEM }] },
        { id: "v2", sku: "S2", inventory_items: [{ inventory_item_id: ITEM }] },
        { id: "v3", sku: "S3", manage_inventory: false },
      ],
      [row({})],
    );
    expect(unread(views).map((v) => v.id)).toEqual(["v2"]);
  });
});

describe("switching counting on", () => {
  it("is offered only for a variant with no stock item linked", () => {
    const one = { inventory_item_id: ITEM, required_quantity: 1 };
    const [none, single, kit] = variantStock(
      [
        { id: "a", sku: null, manage_inventory: false, inventory_items: [] },
        { id: "b", sku: null, manage_inventory: false, inventory_items: [one] },
        { id: "c", sku: null, manage_inventory: false, inventory_items: [one, one] },
      ],
      [],
    );
    expect(none).toMatchObject({ kind: "untracked", canCountOn: true, kit: false });
    expect(single).toMatchObject({ kind: "untracked", canCountOn: false, kit: false });
    expect(kit).toMatchObject({ kind: "untracked", canCountOn: false, kit: true });
  });
});

describe("a kit whose parts lie at different locations", () => {
  it("is never at no location: units can be sold without a whole set at one place", () => {
    const one = { inventory_item_id: ITEM, required_quantity: 1 };
    const views = variantStock(
      [{ id: "v1", sku: null, inventory_items: [one, { ...one, inventory_item_id: "iitem_2" }] }],
      [row({ inventory_item_id: null, levels: {}, available: 3, status: "low" })],
    );
    expect(stockSummary(views, places)).toEqual({
      units: 3,
      places: 0,
      state: "low",
      atNoLocation: false,
    });
  });
});

describe("loadStock", () => {
  const answer = (rows: StockRow[], count: number) => ({
    locations: places,
    rows,
    count,
    offset: 0,
    limit: 100,
  });
  beforeEach(() => adminFetch.mockReset());

  it("reads every page of the name search and keeps this product's rows", async () => {
    adminFetch
      .mockResolvedValueOnce(answer([row({ product_id: "other" })], 250))
      .mockResolvedValueOnce(answer([row({ variant_id: "v1" })], 250))
      .mockResolvedValueOnce(answer([row({ product_id: "other", variant_id: "x" })], 250));
    const stock = await loadStock("p1", "Dome Camera");
    expect(adminFetch.mock.calls.map((c) => c[0])).toEqual([
      "/admin/stock-by-location?q=Dome%20Camera&limit=100&offset=0",
      "/admin/stock-by-location?q=Dome%20Camera&limit=100&offset=100",
      "/admin/stock-by-location?q=Dome%20Camera&limit=100&offset=200",
    ]);
    expect(stock.rows.map((r) => r.variant_id)).toEqual(["v1"]);
    expect(stock.locations).toEqual(places);
  });

  it("stops after 10 pages; a row it did not reach is unread, not zero", async () => {
    adminFetch.mockResolvedValue(answer([row({ product_id: "other" })], 5000));
    const stock = await loadStock("p1", "Camera");
    expect(adminFetch).toHaveBeenCalledTimes(10);
    const views = variantStock(
      [{ id: "v1", sku: null, inventory_items: [{ inventory_item_id: ITEM }] }],
      stock.rows,
    );
    expect(unread(views).map((v) => v.id)).toEqual(["v1"]);
  });
});

describe("parseQuantity", () => {
  it("takes whole numbers from 0 to 1,000,000 only", () => {
    expect(parseQuantity("0")).toBe(0);
    expect(parseQuantity(" 42 ")).toBe(42);
    expect(parseQuantity("1000000")).toBe(1_000_000);
    for (const bad of ["", "-1", "1.5", "1e3", "1000001", "12a", "1,000"]) {
      expect(parseQuantity(bad)).toBeNull();
    }
  });
});

describe("stockSearch", () => {
  it("cuts the name to the route's 100 characters", () => {
    expect(stockSearch("x".repeat(150))).toHaveLength(100);
    expect(stockSearch("Dome")).toBe("Dome");
  });
});
