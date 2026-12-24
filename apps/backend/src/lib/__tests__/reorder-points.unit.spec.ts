import {
  capPerLocation,
  removeOrphanPoints,
  reorderHits,
  withReorderPoints,
  type Point,
} from "../reorder-points";
import type { StockRow } from "../stock-by-location";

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
    expect(r).toMatchObject({ status: "low", reorder_at: null, reorder_at_by_location: {} });
  });

  it("an all-locations point: low at or below it, in above it, whatever the shop's level says", () => {
    const rows = [
      row("at", { [A]: [3, 0], [B]: [2, 0] }, "in"), // 5 can be sold
      row("below", { [A]: [10, 6] }, "in"), // 4 can be sold (6 reserved)
      row("above", { [A]: [2, 0] }, "low"), // 2: low for the shop, fine for its point of 1
      row("none", {}, "out"),
    ];
    const points = ["at", "below", "none"].map((v) => point(v, null, 5));
    const out = withReorderPoints(rows, [...points, point("above", null, 1)], [A, B]);
    expect(out.map((r) => [r.variant_id, r.status, r.reorder_at])).toEqual([
      ["at", "low", 5],
      ["below", "low", 5],
      ["above", "in", 1],
      ["none", "out", 5],
    ]);
  });

  it("a location's point looks at that location alone; a location without a level has 0", () => {
    const rows = [
      row("v1", { [A]: [50, 0], [B]: [3, 1] }, "in"),
      row("v2", { [A]: [50, 0] }, "in"),
    ];
    const out = withReorderPoints(rows, [point("v1", B, 2), point("v2", B, 0)], [A, B]);
    expect(out[0]).toMatchObject({
      status: "low",
      reorder_at: null,
      reorder_at_by_location: { [B]: 2 },
    });
    expect(reorderHits(out[0]!)).toEqual([{ location_id: B, available: 2, reorder_at: 2 }]);
    // Nothing at B and a point of 0 there: reached, though A has plenty.
    expect(out[1]).toMatchObject({ status: "low" });
    expect(withReorderPoints(rows, [point("v1", B, 1)], [A, B])[0]!.status).toBe("in");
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
    expect(r).toMatchObject({ status: "in", reorder_at_by_location: {} });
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
