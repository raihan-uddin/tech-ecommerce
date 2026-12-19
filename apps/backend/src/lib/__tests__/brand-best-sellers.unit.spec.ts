import type { MedusaContainer } from "@medusajs/framework/types";
import {
  BEST_SELLERS_LIMIT,
  BEST_SELLERS_RETURNED,
  cachedBrandBestSellers,
  rankBrandBestSellers,
  resetBrandBestSellersCache,
  sellableBestSellers,
} from "../brand-best-sellers";
import { UNITS_SOLD_TTL_MS } from "../builder/units-sold";
import { getStockState } from "../stock-state";

jest.mock("../stock-state", () => ({ getStockState: jest.fn() }));

// Brand hub best-sellers (issue 165): units per variant (the #1458 rules, tested in
// builder/__tests__/units-sold.unit.spec.ts) summed per published product, ranked per brand.
// Run against a real database in integration-tests/http/brand-best-sellers.spec.ts.

type Row = Record<string, unknown>;

/** First query: units per variant. Second: variant → product handle and brand. */
function fakeContainer(units: Row[], products: Row[] | Error = []) {
  const raw = jest.fn(async (sql: string) => {
    if (/from order_line_item/.test(sql)) return { rows: units };
    if (products instanceof Error) throw products;
    return { rows: products };
  });
  return { raw, container: { resolve: () => ({ raw }) } as unknown as MedusaContainer };
}

describe("brand best-sellers (issue 165)", () => {
  beforeEach(() => resetBrandBestSellersCache());
  afterEach(() => jest.useRealTimers());

  it("counts the last 30 days and maps only published, linked products", async () => {
    const { raw, container } = fakeContainer([{ variant_id: "var_a", units: 3 }]);
    const now = new Date("2026-12-19T06:00:00Z");
    await rankBrandBestSellers(container, now);
    const [units, products] = raw.mock.calls as unknown as [string, unknown[]][];
    expect(units![1]).toEqual([new Date("2026-11-19T06:00:00Z"), now]);
    expect(products![0]).toMatch(/p\.status = 'published'/);
    expect(products![0]).toMatch(/p\.deleted_at is null/);
    expect(products![0]).toMatch(/l\.deleted_at is null/);
    expect(products![1]).toEqual([["var_a"]]);
  });

  it("sums variants per product and ranks per brand, most units first, ties A–Z", async () => {
    const { container } = fakeContainer(
      [
        { variant_id: "var_a1", units: 2 },
        { variant_id: "var_a2", units: 3 },
        { variant_id: "var_b", units: 4 },
        { variant_id: "var_c", units: 5 },
        { variant_id: "var_d", units: 1 },
        { variant_id: "var_gone", units: 9 },
      ],
      [
        { variant_id: "var_a1", product_id: "p_a", handle: "cam-a", brand_id: "brand_1" },
        { variant_id: "var_a2", product_id: "p_a", handle: "cam-a", brand_id: "brand_1" },
        { variant_id: "var_b", product_id: "p_b", handle: "cam-b", brand_id: "brand_1" },
        { variant_id: "var_c", product_id: "p_c", handle: "cam-c", brand_id: "brand_2" },
        { variant_id: "var_d", product_id: "p_d", handle: "cam-d", brand_id: "brand_2" },
      ],
    );
    const ranked = await rankBrandBestSellers(container);
    // cam-a 5 and cam-b 4; an unpublished product (var_gone) has no row and is left out.
    expect(ranked.get("brand_1")?.map((p) => p.handle)).toEqual(["cam-a", "cam-b"]);
    expect(ranked.get("brand_2")).toEqual([
      { id: "p_c", handle: "cam-c" },
      { id: "p_d", handle: "cam-d" },
    ]);
  });

  it("keeps the first 20 of a brand and asks nothing more when nothing sold", async () => {
    const many = Array.from({ length: BEST_SELLERS_LIMIT + 5 }, (_, i) => ({
      variant_id: `var_${i}`,
      units: 100 - i,
    }));
    const { container } = fakeContainer(
      many,
      many.map((u, i) => ({
        variant_id: u.variant_id,
        product_id: `prod_${i}`,
        handle: `p-${i}`,
        brand_id: "brand_1",
      })),
    );
    expect((await rankBrandBestSellers(container)).get("brand_1")).toHaveLength(BEST_SELLERS_LIMIT);

    const none = fakeContainer([]);
    expect((await rankBrandBestSellers(none.container)).size).toBe(0);
    expect(none.raw).toHaveBeenCalledTimes(1);
  });

  it("reads once an hour for every brand, and does not keep a failed read", async () => {
    jest.useFakeTimers({ now: new Date("2026-12-19T06:00:00Z") });
    const { raw, container } = fakeContainer([{ variant_id: "var_a", units: 1 }]);
    await cachedBrandBestSellers(container);
    await cachedBrandBestSellers(container);
    expect(raw).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(UNITS_SOLD_TTL_MS + 1);
    await cachedBrandBestSellers(container);
    expect(raw).toHaveBeenCalledTimes(4);

    resetBrandBestSellersCache();
    const failing = fakeContainer([{ variant_id: "var_a", units: 1 }], new Error("db down"));
    await expect(cachedBrandBestSellers(failing.container)).rejects.toThrow("db down");
    const ok = fakeContainer([]);
    await cachedBrandBestSellers(ok.container);
    expect(ok.raw).toHaveBeenCalledTimes(1);
  });

  it("returns only products that can be sold now, at most 10 handles", async () => {
    const ranked = Array.from({ length: 14 }, (_, i) => ({ id: `prod_${i}`, handle: `p-${i}` }));
    jest
      .mocked(getStockState)
      .mockResolvedValue(
        Object.fromEntries(
          ranked.map((p, i) => [
            p.id,
            { stock_state: i === 0 || i === 2 ? "out" : i === 3 ? "low" : "in", variants: {} },
          ]),
        ) as never,
      );
    const { container } = fakeContainer([]);
    const handles = await sellableBestSellers(container, ranked);
    expect(handles).toHaveLength(BEST_SELLERS_RETURNED);
    expect(handles.slice(0, 3)).toEqual(["p-1", "p-3", "p-4"]);
    expect(await sellableBestSellers(container, [])).toEqual([]);
  });
});
