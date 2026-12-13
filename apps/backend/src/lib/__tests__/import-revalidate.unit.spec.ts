import { importRevalidationBatches, revalidateAfterImport } from "../import-revalidate";

const logger = { warn: jest.fn(), info: jest.fn() } as never;

describe("storefront cache drop after a content import (issue 1098)", () => {
  it("drops listings, the shared catalogue, and each written product and category page", () => {
    expect(
      importRevalidationBatches({ productHandles: ["cam-a", "cam-b"], categoryHandles: ["nvr"] }),
    ).toEqual([["listing", "catalog", "product:cam-a", "product:cam-b", "category:nvr"]]);
  });

  it("still drops listings and the catalogue when only brands were written", () => {
    expect(importRevalidationBatches({ productHandles: [], categoryHandles: [] })).toEqual([
      ["listing", "catalog"],
    ]);
  });

  it("splits into calls of at most 100 tags, without repeats", () => {
    const handles = Array.from({ length: 250 }, (_, i) => `p${i}`);
    const batches = importRevalidationBatches({
      productHandles: [...handles, "p0"],
      categoryHandles: [],
    });
    expect(batches.map((b) => b.length)).toEqual([100, 100, 52]);
    expect(batches[0]!.slice(0, 2)).toEqual(["listing", "catalog"]);
    expect(new Set(batches.flat()).size).toBe(252);
  });

  it("sends every batch and counts the accepted calls", async () => {
    const send = jest.fn(async () => true);
    const handles = Array.from({ length: 120 }, (_, i) => `p${i}`);
    const ok = await revalidateAfterImport(
      { productHandles: handles, categoryHandles: ["nvr"] },
      logger,
      send as never,
    );
    expect(ok).toBe(2);
    expect(send).toHaveBeenCalledTimes(2);
    expect((send.mock.calls[0] as unknown as [string[]])[0]).toContain("catalog");
  });
});
