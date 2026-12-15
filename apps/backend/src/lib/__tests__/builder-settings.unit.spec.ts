import type { MedusaContainer } from "@medusajs/framework/types";
import { builderVariantChoices, builderVariantProblem } from "../builder-settings";

// Builder rules (issue 566): the accessories must be variants that exist; the pickers' lookups.

const A = "variant_01JAAAAAAAAAAAAAAAAA";
const B = "variant_01JBBBBBBBBBBBBBBBBB";

function fake(
  variants: { id: string; title: string; sku?: string; product?: { title: string } }[],
) {
  const listProductVariants = jest.fn(async (filter: { id: string[] }) =>
    variants.filter((v) => filter.id.includes(v.id)),
  );
  const listProducts = jest.fn(async () => [
    {
      id: "prod_1",
      title: "Cat6 cable",
      variants: [{ id: A, title: "305 m", sku: "C6-305" }],
    },
  ]);
  return {
    container: {
      resolve: () => ({ listProductVariants, listProducts }),
    } as unknown as MedusaContainer,
    listProductVariants,
    listProducts,
  };
}

describe("builder accessories exist", () => {
  it("nothing chosen: nothing to check, no lookup", async () => {
    const { container, listProductVariants } = fake([]);
    expect(await builderVariantProblem(container, { balun: null, cat6_per_m: null })).toBeNull();
    expect(listProductVariants).not.toHaveBeenCalled();
  });

  it("names the first accessory whose variant is missing", async () => {
    const { container } = fake([{ id: A, title: "x" }]);
    expect(await builderVariantProblem(container, { balun: A, cat6_per_m: null })).toBeNull();
    expect(await builderVariantProblem(container, { balun: A, conduit_per_m: B })).toBe(
      "accessories.conduit_per_m: this product variant does not exist",
    );
  });
});

describe("accessory picker lookups", () => {
  it("by id: the saved variants with their product's name", async () => {
    const { container } = fake([
      { id: A, title: "Default", sku: "S1", product: { title: "Balun" } },
    ]);
    expect(await builderVariantChoices(container, { ids: [A, B] })).toEqual([
      { id: A, title: "Default", product_title: "Balun", sku: "S1" },
    ]);
  });

  it("by search: variants of the products that match, and nothing for an empty search", async () => {
    const { container, listProducts } = fake([]);
    expect(await builderVariantChoices(container, { q: "  " })).toEqual([]);
    expect(listProducts).not.toHaveBeenCalled();
    expect(await builderVariantChoices(container, { q: "cat6" })).toEqual([
      { id: A, title: "305 m", product_title: "Cat6 cable", sku: "C6-305" },
    ]);
  });
});
