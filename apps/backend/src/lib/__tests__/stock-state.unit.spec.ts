import type { MedusaContainer } from "@medusajs/framework/types";
import {
  DEFAULT_IN_STOCK_MIN,
  getStockState,
  inStockMin,
  outOfStockListing,
  productInStockMin,
  productStockByLocation,
  sellableLocations,
  stockOf,
  variantAvailability,
  variantQty,
} from "../stock-state";
import { availableQuantities } from "../../workflows/demand/back-in-stock";
import { JOB_ALERT } from "../job-alerts";

type Level = { location_id: string; stocked_quantity: number; reserved_quantity: number };
const at = (location_id: string, stocked_quantity: number, reserved_quantity = 0): Level => ({
  location_id,
  stocked_quantity,
  reserved_quantity,
});

/** A container whose queries answer from these rows; `channels` null = the read fails. */
function shop(opts: {
  variants: object[];
  /** Locations linked per sales channel; the shop's own is `web`. */
  channels: Record<string, (string | null)[]> | null;
  own?: string | null;
}) {
  const error = jest.fn();
  const graph = jest.fn(
    async ({ entity, filters }: { entity: string; filters?: { id?: string } }) => {
      if (entity === "product_variant") return { data: opts.variants };
      if (!opts.channels) throw new Error("db down");
      if (entity === "store")
        return { data: [{ default_sales_channel_id: opts.own === undefined ? "web" : opts.own }] };
      const linked = opts.channels[filters!.id!];
      return {
        data: linked
          ? [{ id: filters!.id, stock_locations: linked.map((id) => id && { id }) }]
          : [],
      };
    },
  );
  const container = {
    hasRegistration: () => true,
    resolve: (key: string) =>
      key === "query"
        ? { graph }
        : key === "logger"
          ? { error }
          : { getSetting: async () => ({ in_stock_min: 4 }) },
  } as unknown as MedusaContainer;
  return { container, error };
}
const single = (id: string, levels: Level[]) => ({
  id: `v_${id}`,
  product_id: id,
  manage_inventory: true,
  inventory_items: [{ required_quantity: 1, inventory: { location_levels: levels } }],
});

describe("stock state boundaries (#314)", () => {
  it("default threshold 4: 0 out, 1 and 3 low with the count, 4 in", () => {
    expect(DEFAULT_IN_STOCK_MIN).toBe(4);
    expect(stockOf(0)).toEqual({ stock_state: "out" });
    expect(stockOf(1)).toEqual({ stock_state: "low", low_stock_qty: 1 });
    expect(stockOf(3)).toEqual({ stock_state: "low", low_stock_qty: 3 });
    expect(stockOf(4)).toEqual({ stock_state: "in" });
  });

  it("never a negative count; untracked stock is always in", () => {
    expect(stockOf(-2)).toEqual({ stock_state: "out" });
    expect(stockOf(null)).toEqual({ stock_state: "in" });
  });

  it("follows the shop's threshold; 1 means nothing is ever low", () => {
    expect(stockOf(9, 10)).toEqual({ stock_state: "low", low_stock_qty: 9 });
    expect(stockOf(10, 10)).toEqual({ stock_state: "in" });
    expect(stockOf(1, 1)).toEqual({ stock_state: "in" });
    expect(stockOf(0, 1)).toEqual({ stock_state: "out" });
  });

  it("reads in_stock_min from shop settings, default when unset or invalid", async () => {
    const container = (value: unknown) =>
      ({
        hasRegistration: () => true,
        resolve: () => ({ getSetting: async () => value }),
      }) as unknown as MedusaContainer;
    expect(await inStockMin(container({ in_stock_min: 7 }))).toBe(7);
    expect(await inStockMin(container(null))).toBe(4);
    expect(await inStockMin(container({ in_stock_min: 0 }))).toBe(4);
  });
});

describe("a product's own low-stock level and the listing order (issue 817)", () => {
  it("reads metadata.in_stock_min: a whole number from 1 to 1000, else none", () => {
    expect(productInStockMin({ in_stock_min: 6 })).toBe(6);
    for (const v of [0, 1001, 2.5, "6", "", null]) {
      expect(productInStockMin({ in_stock_min: v })).toBeNull();
    }
    expect(productInStockMin(null)).toBeNull();
  });

  it("the product's level wins over the shop's, per product", async () => {
    const level = (qty: number) => ({
      required_quantity: 1,
      inventory: { location_levels: [at("A", qty)] },
    });
    const rows = [
      // 5 units: low against its own level 10, in stock against the shop's 4.
      {
        id: "v1",
        product_id: "p1",
        product: { metadata: { in_stock_min: 10 } },
        inventory_items: [level(5)],
      },
      { id: "v2", product_id: "p2", product: { metadata: {} }, inventory_items: [level(5)] },
    ];
    const { container } = shop({ variants: rows, channels: { web: ["A"] } });
    const s = await getStockState(container, ["p1", "p2"]);
    expect(s.p1).toMatchObject({ stock_state: "low", low_stock_qty: 5 });
    expect(s.p1!.variants.v1).toEqual({ stock_state: "low", low_stock_qty: 5 });
    expect(s.p2).toMatchObject({ stock_state: "in" });
  });

  it("listing order: last unless the shop chose natural or hide", async () => {
    const container = (value: unknown) =>
      ({
        hasRegistration: () => true,
        resolve: () => ({ getSetting: async () => value }),
      }) as unknown as MedusaContainer;
    expect(await outOfStockListing(container(null))).toBe("last");
    expect(await outOfStockListing(container({ in_stock_min: 4 }))).toBe("last");
    expect(await outOfStockListing(container({ out_of_stock_listing: "natural" }))).toBe("natural");
    expect(await outOfStockListing(container({ out_of_stock_listing: "hide" }))).toBe("hide");
    expect(await outOfStockListing(container({ out_of_stock_listing: "odd" }))).toBe("last");
  });
});

describe("only stock at locations the shop sells from counts (issue 1761)", () => {
  const states = async (container: MedusaContainer, ...ids: string[]) =>
    Object.fromEntries(
      Object.entries(await getStockState(container, ids)).map(([id, s]) => [
        id,
        s.stock_state === "low" ? s.low_stock_qty : s.stock_state,
      ]),
    );

  // Both shops today: one location, linked. The old count (every level) must not change.
  it("one linked location: exactly the count over every level, for any quantities", async () => {
    const cases = [
      single("none", []),
      single("zero", [at("A", 0)]),
      single("one", [at("A", 1)]),
      single("reserved", [at("A", 5, 2)]),
      single("oversold", [at("A", 1, 3)]),
      single("plenty", [at("A", 40)]),
      { id: "v_untracked", product_id: "untracked", manage_inventory: false, inventory_items: [] },
      { id: "v_noitem", product_id: "noitem", manage_inventory: true, inventory_items: [] },
      {
        id: "v_set",
        product_id: "set",
        manage_inventory: true,
        inventory_items: [
          { required_quantity: 2, inventory: { location_levels: [at("A", 7)] } },
          { required_quantity: 1, inventory: { location_levels: [at("A", 9)] } },
        ],
      },
    ];
    for (const v of cases) expect(variantQty(v, new Set(["A"]))).toBe(variantQty(v, null));
    const { container, error } = shop({ variants: cases, channels: { web: ["A"] } });
    expect(await variantAvailability(container, ["any"])).toEqual({
      v_none: 0,
      v_zero: 0,
      v_one: 1,
      v_reserved: 3,
      v_oversold: 0,
      v_plenty: 40,
      v_untracked: null,
      v_noitem: 0,
      v_set: 3,
    });
    expect([...(await availableQuantities(container, ["any"])).values()]).toEqual([
      0,
      0,
      1,
      3,
      0,
      40,
      Infinity,
      0,
      3,
    ]);
    expect(error).not.toHaveBeenCalled();
  });

  it("skips unlinked and deleted locations and another channel's; one line comes from one linked one (issue 1775)", async () => {
    const variants = [
      single("unlinked", [at("A", 0), at("U", 9)]),
      single("deleted", [at("GONE", 9)]),
      single("wholesale", [at("W", 9)]),
      single("both", [at("A", 1), at("B", 2), at("U", 9)]),
      {
        id: "v_split",
        product_id: "split",
        manage_inventory: true,
        inventory_items: [
          { required_quantity: 1, inventory: { location_levels: [at("A", 2)] } },
          { required_quantity: 1, inventory: { location_levels: [at("B", 3), at("U", 9)] } },
        ],
      },
    ];
    // A deleted location comes back as null in the channel's list.
    const { container } = shop({
      variants,
      channels: { web: ["A", "B", null], wholesale: ["W", "U"] },
    });
    expect(await states(container, "unlinked", "deleted", "wholesale", "both", "split")).toEqual({
      unlinked: "out",
      deleted: "out",
      wholesale: "out",
      both: 2,
      split: "out",
    });
    expect(Object.fromEntries(await availableQuantities(container, ["any"]))).toEqual({
      v_unlinked: 0,
      v_deleted: 0,
      v_wholesale: 0,
      v_both: 2,
      v_split: 0,
    });
  });

  it.each([
    ["no location is linked", { channels: { web: [] } }],
    ["the only linked location was deleted", { channels: { web: [null] } }],
    ["the channel is gone", { channels: {} }],
    ["the store has no channel", { channels: { web: ["A"] }, own: null }],
  ])("%s: not shown as sold out, the owner is alerted, no email goes out", async (_, setup) => {
    // The alert is hourly per process: a healthy read resets it.
    await sellableLocations(shop({ variants: [], channels: { web: ["A"] } }).container);
    const { container, error } = shop({
      variants: [single("p", [at("A", 9)]), single("q", [at("A", 0)])],
      ...setup,
    });
    expect(await states(container, "p", "q")).toEqual({ p: "in", q: "out" });
    expect(await variantAvailability(container, ["p"])).toEqual({ v_p: 9, v_q: 0 });
    // The alerts stay `active` until the shop can sell again.
    expect((await availableQuantities(container, ["v_p"])).size).toBe(0);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toContain(`${JOB_ALERT} stock: no stock location is linked`);
  });

  it("a failed read of the links throws: never a list of sold-out products", async () => {
    const { container } = shop({ variants: [single("p", [at("A", 9)])], channels: null });
    await expect(getStockState(container, ["p"])).rejects.toThrow("db down");
    await expect(variantAvailability(container, ["p"])).rejects.toThrow("db down");
    await expect(availableQuantities(container, ["v_p"])).rejects.toThrow("db down");
  });
});

describe("a product's units by location (issue 2312)", () => {
  const tracked = (...levels: Level[][]) => ({
    manage_inventory: true,
    inventory_items: levels.map((location_levels) => ({
      required_quantity: 1,
      inventory: { location_levels },
    })),
  });

  it("one variant: free units per location; the total only where the shop sells", () => {
    expect(
      productStockByLocation(
        [tracked([at("A", 8), at("W", 31, 1), at("X", 4)])],
        new Set(["A", "W"]),
      ),
    ).toEqual({ total: 38, by_location: { A: 8, W: 30, X: 4 } });
    // No selling location known (setup mistake): every location counts, as the stock state does.
    expect(productStockByLocation([tracked([at("A", 8), at("X", 4)])], null)?.total).toBe(12);
  });

  it("several variants are summed per location", () => {
    expect(
      productStockByLocation(
        [tracked([at("A", 2)]), tracked([at("A", 3), at("W", 5)])],
        new Set(["A", "W"]),
      ),
    ).toEqual({ total: 10, by_location: { A: 5, W: 5 } });
  });

  it("a kit or bundle counts as many as its scarcest part allows; oversold is 0", () => {
    const kit = {
      manage_inventory: true,
      inventory_items: [
        { required_quantity: 2, inventory: { location_levels: [at("A", 7), at("W", 1)] } },
        { required_quantity: 1, inventory: { location_levels: [at("A", 9)] } },
      ],
    };
    expect(productStockByLocation([kit], new Set(["A", "W"]))).toEqual({
      total: 3, // the sum of the locations: the parts at W make no kit (issue 2329)
      by_location: { A: 3, W: 0 },
    });
    expect(productStockByLocation([tracked([at("A", 1, 3)])], new Set(["A"]))).toEqual({
      total: 0,
      by_location: { A: 0 },
    });
  });

  it("not counted (managed inventory off on any variant): null; no level: nothing listed", () => {
    expect(
      productStockByLocation(
        [tracked([at("A", 8)]), { manage_inventory: false, inventory_items: [] }],
        null,
      ),
    ).toBeNull();
    expect(productStockByLocation([tracked([])], null)).toEqual({ total: 0, by_location: {} });
    expect(productStockByLocation([], null)).toEqual({ total: 0, by_location: {} });
  });
});
