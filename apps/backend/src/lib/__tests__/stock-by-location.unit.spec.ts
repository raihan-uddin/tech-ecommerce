import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import type { StaffAccess } from "../../modules/staff-rbac/service";
import {
  forgetStockByLocation,
  loadStockByLocation,
  mayEditAt,
  queryStock,
  stockRow,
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
    expect(stockRow(variant(), ["A", "B"], 4, null)).toEqual({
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

  it("low is about the location with the most, as one order line comes from one (issue 1775); another near-empty one is not low", () => {
    const at = (a: number, b: number) =>
      stockRow(
        variant({
          inventory_items: [
            {
              inventory_item_id: "iitem_1",
              inventory: { location_levels: [level("A", a), level("B", b)] },
            },
          ],
        }),
        ["A", "B"],
        4,
        null,
      ).status;
    expect(at(1, 9)).toBe("in"); // one left at A, nine to buy at B
    expect(at(2, 2)).toBe("low"); // two and two: two on one line
    expect(at(2, 1)).toBe("low"); // two on one line
    expect(at(0, 0)).toBe("out");
  });

  it("a kit with its parts at different locations is out: no location holds a whole one (issue 1775)", () => {
    const v = variant({
      inventory_items: [
        {
          inventory_item_id: "cam",
          inventory: { location_levels: [level("A", 6), level("B", 0)] },
        },
        {
          inventory_item_id: "dvr",
          inventory: { location_levels: [level("A", 0), level("B", 6)] },
        },
      ],
    });
    expect(stockRow(v, ["A", "B"], 4, null)).toMatchObject({ available: 6, status: "out" });
  });

  describe("only locations the shop sells from count (issue 1761)", () => {
    const sells = new Set(["A"]);

    it("an unlinked location keeps its column, and does not make the product in stock", () => {
      const row = stockRow(variant(), ["A", "B"], 9, sells);
      expect(row).toMatchObject({
        levels: { A: { stocked: 10, reserved: 2 }, B: { stocked: 3, reserved: 0 } },
        available: 8, // not 11
        status: "low",
      });
      expect(stockRow(variant(), ["A", "B"], 9, new Set(["C"]))).toMatchObject({
        available: 0,
        status: "out",
      });
    });

    it("a deleted location has no column, and its leftover stock counts for nothing", () => {
      const v = variant({
        inventory_items: [
          {
            inventory_item_id: "iitem_1",
            inventory: { location_levels: [level("A", 2), level("gone", 50)] },
          },
        ],
      });
      expect(stockRow(v, ["A"], 4, sells)).toMatchObject({
        levels: { A: { stocked: 2, reserved: 0 } },
        available: 2,
        status: "low",
      });
    });

    it("a set with a part only at a deleted location cannot be sold", () => {
      const v = variant({
        inventory_items: [
          { inventory_item_id: "cam", inventory: { location_levels: [level("A", 6)] } },
          { inventory_item_id: "dvr", inventory: { location_levels: [level("gone", 6)] } },
        ],
      });
      expect(stockRow(v, ["A"], 4, sells)).toMatchObject({
        levels: {},
        available: 0,
        status: "out",
      });
    });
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
        null,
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
      null,
    );
    expect(row).toMatchObject({ levels: { A: { stocked: 2, reserved: 2 } }, status: "out" });
  });

  it("no inventory item or no level: nothing at that location, and not editable in place", () => {
    expect(stockRow(variant({ inventory_items: [] }), ["A"], 4, null)).toMatchObject({
      inventory_item_id: null,
      levels: {},
      status: "out",
    });
    expect(stockRow(variant(), ["C"], 4, null).levels).toEqual({});
  });

  it("one item, one unit per sale (1 or not set): editable in place", () => {
    const one = (required_quantity?: number | null) =>
      stockRow(
        variant({
          inventory_items: [
            {
              inventory_item_id: "iitem_1",
              required_quantity,
              inventory: { location_levels: [level("A", 10)] },
            },
          ],
        }),
        ["A"],
        4,
        null,
      );
    for (const per of [1, null, undefined]) {
      expect(one(per)).toMatchObject({
        inventory_item_id: "iitem_1",
        levels: { A: { stocked: 10 } },
      });
    }
  });

  it("a bundle of several units of one item shows whole bundles and is not editable in place (issue 1615)", () => {
    const row = stockRow(
      variant({
        inventory_items: [
          {
            inventory_item_id: "iitem_1",
            required_quantity: 4,
            inventory: { location_levels: [level("A", 10, 2)] },
          },
        ],
      }),
      ["A"],
      4,
      null,
    );
    // 10 on the shelf = 2 bundles; saving "2" would have written 2 units, not 8.
    expect(row).toMatchObject({
      inventory_item_id: null,
      levels: { A: { stocked: 2, reserved: 0 } },
      available: 2,
    });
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
      null,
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

  it("one product's rows only, by its id (issue 2335)", () => {
    const [first, ...rest] = rows;
    const mixed = [{ ...first!, product_id: "prod_other" }, ...rest];
    expect(ids(queryStock(mixed, { ...all, product_id: "prod_other" }))).toEqual([
      first!.variant_id,
    ]);
    expect(queryStock(mixed, { ...all, product_id: "prod_none" }).count).toBe(0);
  });

  it("several products' rows only, by their ids (issue 2319)", () => {
    expect(ids(queryStock(rows, { ...all, product_ids: ["prod_3", "prod_1"] }))).toEqual([
      "variant_1",
      "variant_3",
    ]);
    expect(queryStock(rows, { ...all, product_ids: ["prod_none"] }).count).toBe(0);
  });

  it("one page at a time; the count is of everything that matches", () => {
    expect(queryStock(rows, { ...all, limit: 3 })).toMatchObject({ count: 4 });
    expect(ids(queryStock(rows, { ...all, limit: 3 }))).toHaveLength(3);
    expect(ids(queryStock(rows, { ...all, limit: 3, offset: 3 }))).toEqual(["variant_4"]);
    expect(ids(queryStock(rows, { ...all, limit: 3, offset: 6 }))).toEqual([]);
  });
});

describe("stock by location: who may edit where (issues 752, 1615)", () => {
  const staff = (over: Partial<StaffAccess>): StaffAccess => ({
    role: "warehouse_stock",
    permissions: ["stock.view", "stock.edit"],
    disabled: false,
    ...over,
  });

  it("staff limited to a location may edit there only", () => {
    const limited = staff({ location_id: "B" });
    expect([mayEditAt(limited, "A"), mayEditAt(limited, "B")]).toEqual([false, true]);
    expect(mayEditAt(staff({ location_id: "gone" }), "A")).toBe(false);
  });

  it("unscoped staff, staff managers and the Owner may edit everywhere", () => {
    expect(mayEditAt(staff({ location_id: null }), "A")).toBe(true);
    expect(
      mayEditAt(staff({ location_id: "B", permissions: ["stock.edit", "staff.manage"] }), "A"),
    ).toBe(true);
    expect(mayEditAt(staff({ role: "owner", permissions: [], location_id: "B" }), "A")).toBe(true);
  });

  it("without stock.edit nothing is editable", () => {
    expect(mayEditAt(staff({ permissions: ["stock.view"], location_id: "B" }), "B")).toBe(false);
    expect(mayEditAt(staff({ permissions: ["stock.view"] }), "A")).toBe(false);
  });
});

describe("stock by location: every location for everyone, rows kept between requests (issue 1615)", () => {
  const places = [
    { id: "A", name: "Showroom" },
    { id: "B", name: "Warehouse" },
  ];
  /** A container with these locations whose fingerprint query answers `stamp()`. */
  const containerWith = (stamp: () => string | Error, locations = places) =>
    ({
      resolve: (key: string) => {
        if (key === ContainerRegistrationKeys.PG_CONNECTION) {
          return {
            raw: async () => {
              const s = stamp();
              if (s instanceof Error) throw s;
              return { rows: [{ stamp: s }] };
            },
          };
        }
        if (key === Modules.STOCK_LOCATION) return { listStockLocations: async () => locations };
        throw new Error(`unexpected ${key}`);
      },
    }) as never;
  const rows = (ids: string[], sellable: ReadonlySet<string> | null = null) => ({
    rows: [stockRow(variant(), ids, 4, sellable)],
    sellable,
  });
  const limited: StaffAccess = {
    role: "warehouse_stock",
    permissions: ["stock.view", "stock.edit"],
    disabled: false,
    location_id: "B",
  };
  const owner: StaffAccess = { role: "owner", permissions: [], disabled: false };

  beforeEach(() => forgetStockByLocation());

  it("limited staff see every location and its quantities; only their own is editable", async () => {
    const read = jest.fn(async (_c: unknown, ids: string[]) => rows(ids));
    const container = containerWith(() => "a");
    const mine = await loadStockByLocation(container, limited, read);
    expect(mine.locations).toEqual([
      { id: "A", name: "Showroom", skus_in_stock: 1, sells: true, editable: false },
      { id: "B", name: "Warehouse", skus_in_stock: 1, sells: true, editable: true },
    ]);
    expect(mine.rows[0]).toMatchObject({
      levels: { A: { stocked: 10, reserved: 2 }, B: { stocked: 3, reserved: 0 } },
      available: 11,
      status: "in",
    });
    // The same rows for the Owner, who may edit everywhere: read once.
    const all = await loadStockByLocation(container, owner, read);
    expect(all.locations.map((l) => l.editable)).toEqual([true, true]);
    expect(all.rows).toBe(mine.rows);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("says which locations the shop sells from, also from the kept rows; every one when none is linked (issue 1761)", async () => {
    const sells = async (sellable: ReadonlySet<string> | null) => {
      forgetStockByLocation();
      const read = jest.fn(async (_c: unknown, ids: string[]) => rows(ids, sellable));
      const container = containerWith(() => "a");
      const first = await loadStockByLocation(container, owner, read);
      const kept = await loadStockByLocation(container, owner, read);
      expect(read).toHaveBeenCalledTimes(1);
      expect(kept.locations).toEqual(first.locations);
      return kept.locations.map((l) => l.sells);
    };
    expect(await sells(new Set(["A"]))).toEqual([true, false]);
    expect(await sells(null)).toEqual([true, true]);
  });

  it("reads again when the fingerprint or the locations change, and always without a fingerprint", async () => {
    let stamp: string | Error = "a";
    let locations = places;
    const read = jest.fn(async (_c: unknown, ids: string[]) => rows(ids));
    const get = () =>
      loadStockByLocation(
        containerWith(() => stamp, locations),
        owner,
        read,
      );
    await get();
    await get();
    expect(read).toHaveBeenCalledTimes(1);
    stamp = "b"; // a stock level, a product, a link or the shop's low-stock level changed
    await get();
    expect(read).toHaveBeenCalledTimes(2);
    locations = [places[0]!];
    expect((await get()).rows[0]!.levels).toEqual({ A: { stocked: 10, reserved: 2 } });
    expect(read).toHaveBeenCalledTimes(3);
    stamp = new Error("no fingerprint");
    await get();
    await get();
    expect(read).toHaveBeenCalledTimes(5);
  });

  it("requests at the same time share one read; a change meanwhile is read on its own; a failed read is tried again", async () => {
    let stamp = "a";
    const waiting: (() => void)[] = [];
    const read = jest.fn(async (_c: unknown, ids: string[]) => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return rows(ids);
    });
    const container = containerWith(() => stamp);
    const get = () => loadStockByLocation(container, owner, read);
    const tick = () => new Promise((resolve) => setImmediate(resolve));

    const same = [get(), get(), get()];
    await tick();
    expect(read).toHaveBeenCalledTimes(1);
    stamp = "b";
    const newer = get();
    await tick();
    expect(read).toHaveBeenCalledTimes(2);
    waiting.forEach((go) => go());
    const [first, second, third] = await Promise.all(same);
    expect(second!.rows).toBe(first!.rows);
    expect(third!.rows).toBe(first!.rows);
    expect((await newer).rows).not.toBe(first!.rows);

    stamp = "c";
    read.mockRejectedValueOnce(new Error("database"));
    await expect(get()).rejects.toThrow("database");
    const again = get();
    await tick();
    waiting.at(-1)!();
    expect((await again).rows).toHaveLength(1);
  });
});
