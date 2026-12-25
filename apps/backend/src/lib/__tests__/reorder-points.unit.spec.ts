import {
  capPerLocation,
  removeOrphanPoints,
  reorderHits,
  withReorderPoints,
  type Point,
} from "../reorder-points";
import { queryStock, stockRow, type StockRow } from "../stock-by-location";

const row = (
  variant_id: string,
  levels: Record<string, [stocked: number, reserved: number]>,
  status: StockRow["status"],
): StockRow => ({
  variant_id,
  product_id: `p_${variant_id}`,
  product_title: variant_id,
  variant_title: null,
  sku: variant_id,
  inventory_item_id: `i_${variant_id}`,
  levels: Object.fromEntries(
    Object.entries(levels).map(([id, [stocked, reserved]]) => [id, { stocked, reserved }]),
  ),
  available: Object.values(levels).reduce((n, [s, r]) => n + s - r, 0),
  status,
});
const point = (variant_id: string, location_id: string | null, quantity: number): Point => ({
  variant_id,
  location_id,
  quantity,
});

describe("reorder points on the stock rows (issue 316)", () => {
  const A = "loc_a";
  const B = "loc_b";

  it("a row without a point keeps the shop's stock state", () => {
    const [r] = withReorderPoints([row("v1", { [A]: [2, 0] }, "low")], [], [A, B]);
    expect(r).toMatchObject({
      status: "low",
      reorder_at: null,
      reorder_at_by_location: {},
      reorder_reached: [],
    });
  });

  it("an all-locations point: reached at or below it; the status stays the shop's (issue 1676)", () => {
    const rows = [
      row("at", { [A]: [3, 0], [B]: [2, 0] }, "in"), // 5 can be sold
      row("below", { [A]: [10, 6] }, "in"), // 4 can be sold (6 reserved)
      row("above", { [A]: [2, 0] }, "low"), // 2: low for the shop, above its point of 1
      row("none", {}, "out"),
    ];
    const points = ["at", "below", "none"].map((v) => point(v, null, 5));
    const out = withReorderPoints(rows, [...points, point("above", null, 1)], [A, B]);
    expect(out.map((r) => [r.variant_id, r.status, r.reorder_reached])).toEqual([
      ["at", "in", [null]],
      ["below", "in", [null]],
      ["above", "low", []],
      ["none", "out", [null]],
    ]);
  });

  // The page's badge and the daily list both come from reorderHits.
  it("a set with its parts at different locations: the all-locations point counts them together, though the shop cannot sell it (issue 1775)", () => {
    const part = (id: string, location_id: string) => ({
      inventory_item_id: id,
      inventory: { location_levels: [{ location_id, stocked_quantity: 6 }] },
    });
    const set = stockRow(
      { id: "set", product_id: "set", inventory_items: [part("cam", A), part("dvr", B)] },
      [A, B],
      4,
      null,
    );
    const hits = (reorderAt: number) =>
      reorderHits(withReorderPoints([set], [point("set", null, reorderAt)], [A, B])[0]!);
    expect(set).toMatchObject({ status: "out", available: 6 });
    expect(hits(5)).toEqual([]);
    expect(hits(6)).toEqual([{ location_id: null, available: 6, reorder_at: 6 }]);
  });

  it("more reserved than there is (a paid order, issue 1820): both numbers are shown", () => {
    const level = (stocked_quantity: number, reserved_quantity: number) =>
      stockRow(
        {
          id: "v",
          product_id: "p",
          inventory_items: [
            {
              inventory_item_id: "i",
              inventory: {
                location_levels: [{ location_id: A, stocked_quantity, reserved_quantity }],
              },
            },
          ],
        },
        [A],
        4,
        null,
      );
    expect(level(1, 3)).toMatchObject({
      status: "out",
      levels: { [A]: { stocked: 1, reserved: 3 } },
    });
    // Packed before the missing piece was counted in.
    expect(level(-1, 0)).toMatchObject({
      status: "out",
      levels: { [A]: { stocked: -1, reserved: 0 } },
    });
  });

  it("a location's point looks at that location alone; a location without a level has 0", () => {
    const rows = [
      row("v1", { [A]: [50, 0], [B]: [3, 1] }, "in"),
      row("v2", { [A]: [50, 0] }, "in"),
    ];
    const out = withReorderPoints(rows, [point("v1", B, 2), point("v2", B, 0)], [A, B]);
    expect(out[0]).toMatchObject({
      status: "in",
      reorder_reached: [B],
      reorder_at: null,
      reorder_at_by_location: { [B]: 2 },
    });
    expect(reorderHits(out[0]!)).toEqual([{ location_id: B, available: 2, reorder_at: 2 }]);
    // Nothing at B and a point of 0 there: reached, though A has plenty.
    expect(out[1]).toMatchObject({ status: "in", reorder_reached: [B] });
    expect(withReorderPoints(rows, [point("v1", B, 1)], [A, B])[0]!.reorder_reached).toEqual([]);
  });

  it("both kinds of point on one row: each is reported when reached", () => {
    const [r] = withReorderPoints(
      [row("v1", { [A]: [1, 0], [B]: [1, 0] }, "in")],
      [point("v1", null, 2), point("v1", A, 1), point("v1", B, 0)],
      [A, B],
    );
    expect(reorderHits(r!)).toEqual([
      { location_id: null, available: 2, reorder_at: 2 },
      { location_id: A, available: 1, reorder_at: 1 },
    ]);
  });

  it("the stored list is capped per location: one location's lines never push out another's (issue 1736)", () => {
    const items = [A, A, null, A, null, null, B].map((location_id, n) => ({ location_id, n }));
    const { counts, items: kept } = capPerLocation(items, 2);
    expect(counts).toEqual({ [A]: 3, "": 3, [B]: 1 });
    expect(kept.map((i) => i.n)).toEqual([0, 1, 2, 4, 6]);
    // The first lines over all locations are always among them, so the whole list reads the same.
    expect(kept.slice(0, 2)).toEqual(items.slice(0, 2));
  });

  it("a point of a location that is not shown is left out", () => {
    const [r] = withReorderPoints([row("v1", { [A]: [9, 0] }, "in")], [point("v1", B, 99)], [A]);
    expect(r).toMatchObject({ status: "in", reorder_at_by_location: {}, reorder_reached: [] });
  });

  // Issue 1676: shop level 4. "Low" is the shop's word; a reorder point only adds its own flag.
  it("shop level 4, reorder point 2: 3 is low, 2 is low and to reorder, 5 in stock with a point of 5 is only to reorder", () => {
    const at = (variant_id: string, stocked: number, reorderAt: number) => ({
      row: stockRow(
        {
          id: variant_id,
          product_id: variant_id,
          inventory_items: [
            {
              inventory_item_id: "i",
              inventory: { location_levels: [{ location_id: A, stocked_quantity: stocked }] },
            },
          ],
        },
        [A],
        4,
        null,
      ),
      point: point(variant_id, null, reorderAt),
    });
    const cases = [at("three", 3, 2), at("two", 2, 2), at("five", 5, 5), at("fine", 5, 2)];
    const out = withReorderPoints(
      cases.map((c) => c.row),
      cases.map((c) => c.point),
      [A],
    );
    expect(out.map((r) => [r.variant_id, r.status, r.reorder_reached])).toEqual([
      ["three", "low", []],
      ["two", "low", [null]],
      ["five", "in", [null]],
      ["fine", "in", []],
    ]);
    // The filter keeps both kinds.
    const kept = queryStock(out, { q: "", low: true, limit: 50, offset: 0 });
    expect(kept.rows.map((r) => r.variant_id)).toEqual(["three", "two", "five"]);
  });
});

describe("points of removed variants (issue 1736)", () => {
  /** The catalogue answers each read with the next list of variant ids. */
  const run = async (...answers: string[][]) => {
    const softDeleteReorderPoints = jest.fn();
    const warn = jest.fn();
    const services: Record<string, unknown> = {
      reorder_point: {
        listReorderPoints: async () =>
          ["a", "b", "c"].map((v) => ({ id: `rop_${v}`, variant_id: v })),
        softDeleteReorderPoints,
      },
      product: { listProductVariants: async () => (answers.shift() ?? []).map((id) => ({ id })) },
      logger: { warn },
    };
    const container = { resolve: (key: string) => services[key] };
    const removed = await removeOrphanPoints(container as never);
    return { removed, deleted: softDeleteReorderPoints.mock.calls, warned: warn.mock.calls.length };
  };

  it("deletes only the points of variants missing from two reads", async () => {
    expect(await run(["a", "b"], [])).toEqual({ removed: 1, deleted: [[["rop_c"]]], warned: 0 });
    expect(await run(["a", "b", "c"])).toEqual({ removed: 0, deleted: [], warned: 0 });
  });

  it("deletes nothing and warns when no variant comes back, or an answer was incomplete", async () => {
    expect(await run([])).toEqual({ removed: 0, deleted: [], warned: 1 });
    expect(await run(["a"], ["b"])).toEqual({ removed: 0, deleted: [], warned: 1 });
  });
});
