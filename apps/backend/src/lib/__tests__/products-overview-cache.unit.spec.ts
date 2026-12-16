import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  forgetOverview,
  getOverviewRows,
  OVERVIEW_MAX_AGE_MS,
  OVERVIEW_TABS,
  overviewRow,
  queryOverview,
  type OverviewRow,
} from "../products-overview";

// Issue 1076: the overview rows are reused while the fingerprint of their tables is unchanged.

/** A container whose PG connection answers the fingerprint query with `stamp()`. */
function containerWith(stamp: () => string | Error) {
  const raw = jest.fn(async () => {
    const s = stamp();
    if (s instanceof Error) throw s;
    return { rows: [{ stamp: s }] };
  });
  const container = {
    resolve: (key: string) => {
      if (key === ContainerRegistrationKeys.PG_CONNECTION) return { raw };
      throw new Error(`unexpected ${key}`);
    },
  };
  return { container: container as never, raw };
}

const row = (i: number): OverviewRow =>
  overviewRow(
    {
      id: `prod_${i}`,
      title: `Camera ${String(i).padStart(4, "0")}`,
      handle: `camera-${i}`,
      status: i % 7 === 0 ? "draft" : "published",
      thumbnail: i % 5 === 0 ? null : "https://cdn.example.com/a.jpg",
      description: i % 11 === 0 ? "" : "Written.",
      metadata: {
        seo_title: "T",
        ...(i % 3 === 0 ? {} : { seo_description: "D" }),
        ...(i % 13 === 0 ? { seo_noindex: true } : {}),
      },
      variants: [{ sku: `SKU-${i}` }],
    },
    { stock_state: i % 4 === 0 ? "out" : i % 4 === 1 ? "low" : "in", low_stock_qty: 2 },
  );

describe("products overview cache (issue 1076)", () => {
  beforeEach(() => forgetOverview());

  it("reads once, then reuses the rows while the fingerprint is unchanged", async () => {
    let stamp = "a";
    const { container } = containerWith(() => stamp);
    const load = jest.fn(async () => [row(1)]);
    expect((await getOverviewRows(container, true, load)).cached).toBe(false);
    expect((await getOverviewRows(container, true, load)).cached).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);

    // Any change to a product, a variant, a link, a stock level, a check or the settings.
    stamp = "b";
    const after = await getOverviewRows(container, true, load);
    expect(after.cached).toBe(false);
    expect(load).toHaveBeenCalledTimes(2);
    expect((await getOverviewRows(container, true, load)).cached).toBe(true);
  });

  it("reads again after the maximum age, even with an unchanged fingerprint", async () => {
    const { container } = containerWith(() => "a");
    const load = jest.fn(async () => [row(1)]);
    const now = jest.spyOn(Date, "now").mockReturnValue(1_000_000);
    try {
      await getOverviewRows(container, true, load);
      now.mockReturnValue(1_000_000 + OVERVIEW_MAX_AGE_MS - 1);
      expect((await getOverviewRows(container, true, load)).cached).toBe(true);
      now.mockReturnValue(1_000_000 + OVERVIEW_MAX_AGE_MS);
      expect((await getOverviewRows(container, true, load)).cached).toBe(false);
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      now.mockRestore();
    }
  });

  it("keeps the rows with and without stock apart", async () => {
    const { container } = containerWith(() => "a");
    const load = jest.fn(async (_c: unknown, withStock: boolean) => [
      withStock ? row(1) : { ...row(1), stock_state: undefined },
    ]);
    const plain = await getOverviewRows(container, false, load);
    const stock = await getOverviewRows(container, true, load);
    expect(plain.rows[0]!.stock_state).toBeUndefined();
    expect(stock.rows[0]!.stock_state).toBe("low");
    expect(load).toHaveBeenCalledTimes(2);
    expect((await getOverviewRows(container, false, load)).rows[0]!.stock_state).toBeUndefined();
  });

  it("concurrent requests share one read", async () => {
    const { container } = containerWith(() => "a");
    let release!: (rows: OverviewRow[]) => void;
    const load = jest.fn(() => new Promise<OverviewRow[]>((r) => (release = r)));
    const both = Promise.all([
      getOverviewRows(container, true, load),
      getOverviewRows(container, true, load),
    ]);
    await new Promise((r) => setImmediate(r));
    release([row(1)]);
    const [a, b] = await both;
    expect(load).toHaveBeenCalledTimes(1);
    expect(a.rows).toBe(b.rows);
  });

  it("without a fingerprint (the query failed) every request reads the catalogue", async () => {
    const { container } = containerWith(() => new Error("no table"));
    const load = jest.fn(async () => [row(1)]);
    await getOverviewRows(container, true, load);
    await getOverviewRows(container, true, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("the fingerprint covers every table a row is built from", async () => {
    const { container, raw } = containerWith(() => "a");
    await getOverviewRows(container, true, async () => []);
    const sql = (raw.mock.calls[0] as unknown as [string])[0];
    for (const table of [
      "product",
      "product_variant",
      "product_variant_inventory_item",
      "inventory_level",
      "product_check",
      "shop_setting",
    ]) {
      expect(sql).toContain(`from ${table})`);
    }
    // Count, latest date and the sum of all dates (an edit with an older or equal date).
    expect(sql).toContain("count(*) filter (where deleted_at is null)");
    expect(sql).toContain("max(updated_at)");
    expect(sql).toContain("sum(extract(epoch from updated_at))");
  });

  // The "under 1 s" target (live: 1.0-1.2 s for 1,221 products, all of it reading): with the rows
  // kept, a request is the fingerprint query plus filtering in memory.
  it("benchmark: 1,500 products, a warm request takes a few milliseconds", async () => {
    const { container } = containerWith(() => "a");
    const rows = Array.from({ length: 1500 }, (_, i) => row(i + 1));
    await getOverviewRows(container, true, async () => rows);
    const queries = OVERVIEW_TABS.flatMap((tab) => [
      { tab, q: "" },
      { tab, q: "camera 1" },
    ]);
    const started = performance.now();
    for (const { tab, q } of queries) {
      const warm = await getOverviewRows(container, true, async () => {
        throw new Error("read again");
      });
      queryOverview(warm.rows, { tab, q, also: [], limit: 50, offset: 0, tabs: OVERVIEW_TABS });
    }
    const perRequest = (performance.now() - started) / queries.length;
    // Generous for slow CI runners; locally it is well under 5 ms.
    expect(perRequest).toBeLessThan(50);
  });
});
