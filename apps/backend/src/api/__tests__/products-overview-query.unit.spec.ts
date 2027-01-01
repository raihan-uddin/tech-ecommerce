import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";

const queryOverview = jest.fn<{ products: []; count: number; counts: object }, [unknown, unknown]>(
  () => ({ products: [], count: 0, counts: {} }),
);
jest.mock("../../lib/products-overview", () => ({
  ...jest.requireActual("../../lib/products-overview"),
  getOverviewRows: async () => ({ rows: [], cached: true }),
  queryOverview: (rows: unknown, q: unknown) => queryOverview(rows, q),
}));
jest.mock("../../lib/rbac/guard", () => ({
  can: () => true,
  staffAccess: () => ({}),
}));

import { GET } from "../admin/products-overview/route";

const call = async (query: Record<string, string>) => {
  const res = { json: jest.fn(), setHeader: jest.fn() };
  await GET({ query, scope: {} } as unknown as MedusaRequest, res as unknown as MedusaResponse);
  return queryOverview.mock.calls.at(-1)?.[1] as Record<string, unknown>;
};

describe("GET /admin/products-overview: brand and category (issue 2302)", () => {
  beforeEach(() => queryOverview.mockClear());

  it("passes the brand and category on; sub-categories are included by default", async () => {
    expect(await call({ brand: "brand_01ABC", category: "pcat_01XYZ" })).toMatchObject({
      brand: "brand_01ABC",
      category: "pcat_01XYZ",
      subcats: true,
    });
    expect(await call({ category: "pcat_01XYZ", subcats: "no" })).toMatchObject({
      brand: undefined,
      subcats: false,
    });
  });

  it("passes one product's id on (issue 2370)", async () => {
    expect(await call({ id: "prod_01ABC" })).toMatchObject({ id: "prod_01ABC" });
  });

  it("rejects ids that are not Medusa ids and an unknown subcats value", async () => {
    await expect(call({ brand: "x' or 1=1" })).rejects.toThrow();
    await expect(call({ id: "prod_1' or 1=1" })).rejects.toThrow();
    await expect(call({ category: "a".repeat(65) })).rejects.toThrow();
    await expect(call({ subcats: "maybe" })).rejects.toThrow();
    expect(queryOverview).not.toHaveBeenCalled();
  });
});
