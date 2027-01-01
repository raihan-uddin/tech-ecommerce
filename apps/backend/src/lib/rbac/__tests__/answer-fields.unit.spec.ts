import { GET } from "../../../api/ready/route";
import { answerTypesReady, maySelectBy, visibleFields } from "../answer-fields";

// No modules are loaded here, so Medusa has no types: nothing may be shown, and it must be loud.
describe("staff lists without Medusa's types", () => {
  it("GET /ready answers 503, names it, and logs an error", async () => {
    expect(answerTypesReady()).toBe(false);
    const error = jest.fn();
    const resolve = (key: string) => (key === "logger" ? { error } : { raw: async () => [] });
    const json = jest.fn();
    const status = jest.fn(() => ({ json }));
    await GET({ scope: { resolve } } as never, { status } as never);
    expect(status).toHaveBeenCalledWith(503);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ status: "error", postgres: "ok", staff_lists: "down" }),
    );
    expect(error).toHaveBeenCalledWith(expect.stringContaining("staff lists do not work"));
  });

  it("shows no field", () => {
    expect(visibleFields("/admin/products", "id,title,*variants", () => true)).toBe("id");
  });
});

describe("sorting and filtering follow the same field rules as fields", () => {
  const without = (key: string) => key !== "cost.view";
  const all = () => true;
  it("refuses an order by a cost field without cost.view", () => {
    for (const order of ["cost_amount", "-margin_pct", "+variant_cost", " -margin"]) {
      expect(maySelectBy("/admin/products", { order }, without)).toBe(false);
      expect(maySelectBy("/admin/products", { order }, all)).toBe(true);
    }
    expect(maySelectBy("/admin/products", { order: "metadata.margin" }, without)).toBe(false);
    expect(maySelectBy("/admin/products", { order: "-title" }, without)).toBe(true);
  });
  it("refuses an order or a filter by a whole metadata object without cost.view", () => {
    for (const order of ["metadata", "-metadata", "product.metadata"]) {
      expect(maySelectBy("/admin/price-lists", { order }, without)).toBe(false);
      expect(maySelectBy("/admin/product-variants", { order }, without)).toBe(false);
    }
    expect(maySelectBy("/admin/price-lists", { metadata: { flash_deal: "true" } }, without)).toBe(
      false,
    );
    expect(maySelectBy("/admin/price-lists", { order: "-metadata" }, all)).toBe(true);
  });
  it("refuses a filter by a cost field without cost.view", () => {
    expect(maySelectBy("/admin/products", { margin_pct: { $lt: "5" } }, without)).toBe(false);
    expect(maySelectBy("/admin/products", { margin_pct: { $lt: "5" } }, all)).toBe(true);
  });
});
