import type { StaffAccess } from "../../modules/staff-rbac/service";
import {
  queryStock,
  stockRow,
  visibleLocations,
  type StockRow,
  type StockVariant,
} from "../stock-by-location";

const level = (location_id: string, stocked: number, reserved = 0) => ({
  location_id,
  stocked_quantity: stocked,
  reserved_quantity: reserved,
});
const variant = (over: Partial<StockVariant> = {}): StockVariant => ({
  id: "variant_1",
  title: "Default",
  sku: "DH-4MP",
  product_id: "prod_1",
  product: { title: "Bullet 4MP", metadata: null },
  inventory_items: [
    {
      inventory_item_id: "iitem_1",
      required_quantity: 1,
      inventory: { location_levels: [level("A", 10, 2), level("B", 3)] },
    },
  ],
  ...over,
});

describe("stock by location rows (issue 315)", () => {
  it("a quantity per location, the reserved part, and the state from what can be sold", () => {
    expect(stockRow(variant(), ["A", "B"], 4)).toEqual({
      variant_id: "variant_1",
      product_id: "prod_1",
      product_title: "Bullet 4MP",
      variant_title: "Default",
      sku: "DH-4MP",
      inventory_item_id: "iitem_1",
      levels: { A: { stocked: 10, reserved: 2 }, B: { stocked: 3, reserved: 0 } },
      available: 11,
      status: "in",
    });
  });

  it("only the locations asked for count: the state is that of those locations", () => {
    const row = stockRow(variant(), ["B"], 4);
    expect(row.levels).toEqual({ B: { stocked: 3, reserved: 0 } });
    expect(row).toMatchObject({ available: 3, status: "low" });
    expect(stockRow(variant(), [], 4)).toMatchObject({ levels: {}, available: 0, status: "out" });
  });

  it("low and out follow the shop's level, or the product's own", () => {
    const at = (qty: number, metadata: Record<string, unknown> | null = null) =>
      stockRow(
        variant({
          product: { title: "P", metadata },
          inventory_items: [
            {
              inventory_item_id: "iitem_1",
              inventory: { location_levels: [level("A", qty)] },
            },
          ],
        }),
        ["A"],
        4,
      ).status;
    expect([at(4), at(3), at(1), at(0)]).toEqual(["in", "low", "low", "out"]);
    expect(at(8, { in_stock_min: 10 })).toBe("low");
    expect(at(2, { in_stock_min: 2 })).toBe("in");
  });

  it("everything reserved is out, though units are on the shelf", () => {
    const row = stockRow(
      variant({
        inventory_items: [
          { inventory_item_id: "iitem_1", inventory: { location_levels: [level("A", 2, 2)] } },
        ],
      }),
      ["A"],
      4,
    );
    expect(row).toMatchObject({ levels: { A: { stocked: 2, reserved: 2 } }, status: "out" });
  });

  it("no inventory item or no level: nothing at that location, and not editable in place", () => {
    expect(stockRow(variant({ inventory_items: [] }), ["A"], 4)).toMatchObject({
      inventory_item_id: null,
      levels: {},
      status: "out",
    });
    expect(stockRow(variant(), ["C"], 4).levels).toEqual({});
  });

  it("a kit has as many units as its scarcest part, and is not editable in place", () => {
    const row = stockRow(
      variant({
        inventory_items: [
          {
            inventory_item_id: "iitem_cam",
            required_quantity: 4,
            inventory: { location_levels: [level("A", 10), level("B", 8)] },
          },
          {
            inventory_item_id: "iitem_dvr",
            required_quantity: 1,
            inventory: { location_levels: [level("A", 5, 4)] },
          },
        ],
      }),
      ["A", "B"],
      4,
    );
    // A: 10 cameras = 2 kits, 1 free recorder = 1 kit to sell. B has no recorder: no kit there.
    expect(row).toMatchObject({
      inventory_item_id: null,
      levels: { A: { stocked: 2, reserved: 1 } },
      available: 1,
      status: "low",
    });
  });
});

describe("stock by location: search, low-stock filter and pages", () => {
  const row = (n: number, status: StockRow["status"], over: Partial<StockRow> = {}): StockRow => ({
    variant_id: `variant_${n}`,
    product_id: `prod_${n}`,
    product_title: `Camera ${n}`,
    variant_title: null,
    sku: `SKU-${n}`,
    inventory_item_id: `iitem_${n}`,
    levels: {},
    available: 0,
    status,
    ...over,
  });
  const rows = [
    row(1, "in"),
    row(2, "low"),
    row(3, "out"),
    row(4, "in", { product_title: "Recorder", variant_title: "8 channel", sku: null }),
  ];
  const all = { q: "", low: false, limit: 50, offset: 0 };
  const ids = (r: { rows: StockRow[] }) => r.rows.map((x) => x.variant_id);

  it("low stock only keeps low and out", () => {
    expect(queryStock(rows, all).count).toBe(4);
    const low = queryStock(rows, { ...all, low: true });
    expect(low.count).toBe(2);
    expect(ids(low)).toEqual(["variant_2", "variant_3"]);
  });

  it("search matches the product name, the variant name or the SKU, in any case", () => {
    expect(ids(queryStock(rows, { ...all, q: "recorder" }))).toEqual(["variant_4"]);
    expect(ids(queryStock(rows, { ...all, q: "8 CHAN" }))).toEqual(["variant_4"]);
    expect(ids(queryStock(rows, { ...all, q: " sku-2 " }))).toEqual(["variant_2"]);
    expect(queryStock(rows, { ...all, q: "camera", low: true }).count).toBe(2);
    expect(queryStock(rows, { ...all, q: "nothing" })).toEqual({ rows: [], count: 0 });
  });

  it("one page at a time; the count is of everything that matches", () => {
    expect(queryStock(rows, { ...all, limit: 3 })).toMatchObject({ count: 4 });
    expect(ids(queryStock(rows, { ...all, limit: 3 }))).toHaveLength(3);
    expect(ids(queryStock(rows, { ...all, limit: 3, offset: 3 }))).toEqual(["variant_4"]);
    expect(ids(queryStock(rows, { ...all, limit: 3, offset: 6 }))).toEqual([]);
  });
});

describe("stock by location: location scope (issue 752)", () => {
  const all = [{ id: "A" }, { id: "B" }];
  const staff = (over: Partial<StaffAccess>): StaffAccess => ({
    role: "warehouse_stock",
    permissions: ["stock.view", "stock.edit"],
    disabled: false,
    ...over,
  });

  it("staff limited to a location see that location only", () => {
    expect(visibleLocations(staff({ location_id: "B" }), all)).toEqual([{ id: "B" }]);
    expect(visibleLocations(staff({ location_id: "gone" }), all)).toEqual([]);
  });

  it("unscoped staff, staff managers and the Owner see every location", () => {
    expect(visibleLocations(staff({ location_id: null }), all)).toEqual(all);
    expect(
      visibleLocations(staff({ location_id: "B", permissions: ["staff.manage"] }), all),
    ).toEqual(all);
    expect(visibleLocations(staff({ role: "owner", location_id: "B" }), all)).toEqual(all);
  });
});
