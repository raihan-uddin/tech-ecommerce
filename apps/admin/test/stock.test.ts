import { beforeEach, describe, expect, it, vi } from "vitest";

// readStock asks the API through adminFetch.
const adminFetch = vi.fn();
vi.mock("../src/lib/admin-fetch.ts", () => ({ adminFetch: (...a: unknown[]) => adminFetch(...a) }));
import { allowedRoute } from "../src/lib/admin-api.ts";
import {
  kindOf,
  isUnsaved,
  onHandAt,
  openDraft,
  parseQuantity,
  readStock,
  stockSummary,
  StockUnreadError,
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
      [row({ levels: { a: { stocked: 5, reserved: 1 } }, status: "in" })],
      places,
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
          status: "low",
        }),
        row({
          variant_id: "v2",
          levels: { b: { stocked: 8, reserved: 0 } },
          status: "in",
        }),
      ],
      places,
    );
    expect(stockSummary(views, places)).toEqual({
      units: 10,
      places: 2,
      atNoLocation: false,
    });
  });

  it("says when no counted variant is at any location, and is null when none is counted", () => {
    const fresh = variantStock(
      [{ id: "v1", sku: null, inventory_items: [{ inventory_item_id: ITEM }] }],
      [],
      places,
    );
    expect(stockSummary(fresh, places)).toMatchObject({
      units: 0,
      atNoLocation: true,
    });
    const off = variantStock([{ id: "v1", sku: null, manage_inventory: false }], [], places);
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
      places,
    );
    expect(unread(views).map((v) => v.id)).toEqual(["v2"]);
  });
});

describe("switching counting on", () => {
  it("is offered with no stock item or one linked, not for a linked kit", () => {
    const one = { inventory_item_id: ITEM, required_quantity: 1 };
    const [none, single, kit] = variantStock(
      [
        { id: "a", sku: null, manage_inventory: false, inventory_items: [] },
        { id: "b", sku: null, manage_inventory: false, inventory_items: [one] },
        { id: "c", sku: null, manage_inventory: false, inventory_items: [one, one] },
      ],
      [],
      places,
    );
    expect(none).toMatchObject({ kind: "untracked", canCountOn: true, kit: false });
    expect(single).toMatchObject({ kind: "untracked", canCountOn: true, kit: false });
    expect(kit).toMatchObject({ kind: "untracked", canCountOn: false, kit: true });
  });
});

describe("units that can be sold", () => {
  const one = { inventory_item_id: ITEM, required_quantity: 1 };
  const level = (stocked: number, reserved = 0) => ({ stocked, reserved });

  it("a kit whose parts lie at different locations: none, and never 'not counted'", () => {
    const views = variantStock(
      [{ id: "v1", sku: null, inventory_items: [one, { ...one, inventory_item_id: "iitem_2" }] }],
      [row({ inventory_item_id: null, levels: {}, status: "out" })],
      places,
    );
    expect(stockSummary(views, places)).toEqual({ units: 0, places: 0, atNoLocation: false });
  });

  it("a location that owes more than it has takes nothing away from the others", () => {
    const [view] = variantStock(
      [{ id: "v1", sku: null, inventory_items: [one] }],
      [row({ levels: { a: level(1, 4), b: level(5, 1), c: level(9) } })],
      places,
    );
    expect(view!.available).toBe(4);
  });
});

describe("readStock", () => {
  const variant = {
    id: "v1",
    title: "4 MP",
    sku: "S",
    inventory_items: [{ inventory_item_id: ITEM }],
  };
  const answers = (rows: StockRow[]) =>
    adminFetch.mockImplementation(async (path: string) =>
      path.includes("stock-by-location")
        ? {
            locations: places,
            rows,
            count: rows.length,
            offset: 0,
            limit: 100,
            product_status: "low",
          }
        : { product: { variants: [variant] } },
    );
  beforeEach(() => {
    adminFetch.mockReset();
  });

  it("asks for the product by its id and takes the shop's state", async () => {
    answers([row({ levels: { a: { stocked: 3, reserved: 1 } } })]);
    const stock = await readStock("prod_1");
    expect(adminFetch.mock.calls.map((c) => c[0])).toContain(
      "/admin/stock-by-location?product_id=prod_1&limit=100",
    );
    expect(stock.state).toBe("low");
    expect(stock.views[0]).toMatchObject({ title: "4 MP", available: 2 });
    expect(onHandAt(stock, ITEM, "a")).toBe(3);
    expect(onHandAt(stock, ITEM, "b")).toBeUndefined();
  });

  it("fails when a counted variant has no row: unknown, never zero", async () => {
    answers([]);
    await expect(readStock("prod_1")).rejects.toBeInstanceOf(StockUnreadError);
  });
});

describe("a typed number", () => {
  it("stays until it is saved and the stock was read after that", () => {
    const typed = { text: "7", seen: 8 };
    expect(openDraft(typed, 1)).toBe(typed);
    expect(isUnsaved(typed)).toBe(true);
    const saved = { text: "7", seen: 7, savedAt: 1 };
    // The read after the save failed: the last one (1) is older than the save.
    expect(openDraft(saved, 1)).toBe(saved);
    expect(openDraft(saved, 2)).toBeUndefined();
    expect(isUnsaved(saved)).toBe(false);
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
